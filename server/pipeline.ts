import { rm } from "node:fs/promises";
import type { Meeting, Stage } from "../shared/meeting";
import type { Job } from "../shared/rpc";
import { exportMeetingTo, mergeResults, pendingDestinations } from "./exporters";
import { meetingTitle, transcriptLines } from "./render";
import { readSettings } from "./settings";
import { allMeetings, readMeeting, updateMeeting } from "./store";
import { createCompletion, type Paseo, summarize } from "./summary";
import { transcribeFile } from "./transcribe";

interface Task {
  id: string;
  paseo: Paseo;
  transcribe: boolean;
}

/** Processes finished recordings one at a time: transcription, summary, export. */
export class Pipeline {
  readonly jobs = new Map<string, Job>();
  lastError: string | null = null;
  lastFinishedId: string | null = null;
  private tail: Promise<void> = Promise.resolve();
  private readonly abort = new AbortController();
  private readonly since = new Date().toISOString();

  isBusy(id: string): boolean {
    return this.jobs.has(id);
  }

  async enqueue(task: Task): Promise<void> {
    if (this.jobs.has(task.id)) throw new Error("This meeting is already being processed");
    const stage: Stage = task.transcribe ? "transcribing" : "summarizing";
    this.jobs.set(task.id, { id: task.id, title: task.id, stage, progress: null, detail: "In coda" });
    try {
      const meeting = await updateMeeting(task.id, (m) => {
        m.stage = stage;
        m.error = null;
      });
      this.patch(task.id, { title: meetingTitle(meeting) });
    } catch (error) {
      this.jobs.delete(task.id);
      throw error;
    }
    this.tail = this.tail.then(() => this.run(task));
  }

  dispose(): void {
    this.abort.abort();
  }

  /** Meetings left mid-way by a reload or a crash become retryable errors. */
  async recover(): Promise<void> {
    for (const meeting of await allMeetings()) {
      if (meeting.stage === "done" || meeting.stage === "error" || this.jobs.has(meeting.id)) continue;
      // A recording started while recovery is still running is not an interrupted one.
      if (meeting.startedAt >= this.since) continue;
      await updateMeeting(meeting.id, (m) => {
        m.stage = "error";
        m.error = "Processing was interrupted. Retry transcription or regenerate the summary.";
      });
    }
  }

  private patch(id: string, change: Partial<Job>): void {
    const job = this.jobs.get(id);
    if (job) this.jobs.set(id, { ...job, ...change });
  }

  private async stage(id: string, stage: Stage, detail: string): Promise<Meeting> {
    this.patch(id, { stage, detail, progress: null });
    return updateMeeting(id, (m) => {
      m.stage = stage;
    });
  }

  private async run({ id, paseo, transcribe }: Task): Promise<void> {
    try {
      if (this.abort.signal.aborted) return;
      const settings = await readSettings();
      let meeting = await readMeeting(id);

      if (transcribe) {
        if (!meeting.audioFile) throw new Error("The audio of this meeting was not kept");
        await this.stage(id, "transcribing", "Trascrizione");
        const result = await transcribeFile(
          meeting.audioFile,
          settings.stt,
          (progress, detail) => this.patch(id, { progress, detail }),
          this.abort.signal,
        );
        meeting = await updateMeeting(id, (m) => {
          m.segments = result.segments;
          m.warnings = result.warnings;
          m.durationSeconds = result.durationSeconds;
          m.sttModel = result.model;
          m.speakerNames = {};
          m.summary = null;
        });
        // Silence keeps the audio: it usually means a device or permission problem.
        if (!settings.stt.keepAudio && meeting.segments.length && meeting.audioFile) {
          await rm(meeting.audioFile, { force: true });
          meeting = await updateMeeting(id, (m) => {
            m.audioFile = null;
          });
        }
      }

      if (!meeting.segments.length) {
        await updateMeeting(id, (m) => {
          m.stage = "done";
          m.warnings = [...new Set([...m.warnings, "No speech was detected"])];
        });
        this.lastFinishedId = id;
        return;
      }

      await this.stage(id, "summarizing", "Generazione del riassunto");
      // The summary keeps canonical speaker ids; names are applied when rendering.
      const summary = await summarize(
        transcriptLines(meeting.segments, {}),
        settings.llm.stylePrompt,
        createCompletion(settings.llm, paseo),
      );
      meeting = await updateMeeting(id, (m) => {
        m.summary = summary;
      });
      this.patch(id, { title: meetingTitle(meeting) });

      const destinations = pendingDestinations(settings.output, meeting.exports);
      if (destinations.length) {
        meeting = await this.stage(id, "exporting", "Esportazione");
        const results = await exportMeetingTo(meeting, settings.output, destinations);
        await updateMeeting(id, (m) => {
          m.exports = mergeResults(m.exports, results);
        });
        const failed = results.filter((r) => !r.ok);
        if (failed.length) this.lastError = failed.map((r) => `${r.destination}: ${r.detail}`).join("; ");
      }
      await updateMeeting(id, (m) => {
        m.stage = "done";
      });
      this.lastFinishedId = id;
    } catch (error) {
      const message = (error as Error).message;
      this.lastError = message;
      console.error(`Processing ${id} failed: ${message}`);
      await updateMeeting(id, (m) => {
        m.stage = "error";
        m.error = message;
      }).catch(() => {});
    } finally {
      this.jobs.delete(id);
    }
  }
}
