import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { openConversation } from "./server/conversation";
import { enabledDestinations, exportMeetingTo, mergeResults, testDestination } from "./server/exporters";
import { listSttModels, paseoSpeechDefault } from "./server/models";
import { ensureCaptureBinary } from "./server/native";
import { audioDir, localSpeechDir, meetingsDir } from "./server/paths";
import { Pipeline } from "./server/pipeline";
import { type Capture, capturePermissions, startCapture } from "./server/recorder";
import { applyNames, meetingTitle, participants, summaryMarkdown, transcriptLines, namesFor, slugify } from "./server/render";
import { readSecret, readSettings, writeSecret, writeSettings } from "./server/settings";
import { allMeetings, createMeeting, deleteMeeting, matchMeeting, readMeeting, updateMeeting } from "./server/store";
import { getTranscriptTool, searchMeetingsTool } from "./server/tools";
import type { Meeting } from "./shared/meeting";
import {
  archiveMeetingRpc,
  deleteMeetingRpc,
  exportMeetingRpc,
  getMeetingRpc,
  getSettingsRpc,
  getStatusRpc,
  listAvailableModelsRpc,
  createWorkspaceRpc,
  listMeetingsRpc,
  listWorkspacesRpc,
  setMeetingWorkspaceRpc,
  pauseRecordingRpc,
  openConversationRpc,
  permissionsRpc,
  regenerateSummaryRpc,
  renameSpeakerRpc,
  retranscribeRpc,
  startRecordingRpc,
  stopRecordingRpc,
  testExportRpc,
  updateSettingsRpc,
} from "./shared/rpc";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";

interface Active {
  id: string;
  capture: Capture | null;
  stopping: boolean;
}

export default function contribute(server: PluginServerContext) {
  const pipeline = new Pipeline();
  // From Paseo 0.23 the client given to a handler closes when it returns. Processing goes on long
  // after that, so it uses the plugin's own client where the host has one.
  const longLived = (paseo: PluginHandlerContext["paseo"]) => (server as Partial<Pick<PluginServerContext, "paseo">>).paseo ?? paseo;
  // Loads the saved language before anything is rendered.
  void readSettings().catch((error) => console.error("Settings:", error.message));
  let active: Active | null = null;
  void pipeline.recover().catch((error) => console.error("Recovery failed:", error.message));

  const view = (meeting: Meeting) => ({
    meeting,
    title: applyNames(meetingTitle(meeting), namesFor(meeting)),
    participants: participants(meeting),
    summaryMarkdown: summaryMarkdown(meeting),
    transcript: transcriptLines(meeting.segments, namesFor(meeting)),
  });

  const settingsView = async () => ({
    settings: await readSettings(),
    secrets: {
      openaiApiKey: (await readSecret("openaiApiKey")) !== null,
      notionToken: (await readSecret("notionToken")) !== null,
    },
  });

  const assertIdle = (id: string) => {
    if (active?.id === id) throw new Error("Stop the recording first");
    if (pipeline.isBusy(id)) throw new Error("This meeting is still being processed");
  };

  /** Ends the current recording and hands it to the pipeline. */
  async function finish(session: Active, paseo: PluginHandlerContext["paseo"]) {
    session.stopping = true;
    const capture = session.capture!;
    const { seconds, error } = await capture.stop();
    if (active === session) active = null;
    await updateMeeting(session.id, (m) => {
      m.durationSeconds = seconds;
      m.warnings = [...capture.warnings, ...(error ? [error] : [])];
    });
    await pipeline.enqueue({ id: session.id, paseo: longLived(paseo), transcribe: true });
  }

  server.handle(startRecordingRpc, async ({ workspaceId }, { paseo }) => {
    if (active) throw new Error("A recording is already running");
    const session: Active = { id: "", capture: null, stopping: false };
    active = session;
    try {
      const binary = await ensureCaptureBinary();
      const meeting = await createMeeting(new Date(), workspaceId ?? null);
      session.id = meeting.id;
      await mkdir(audioDir(), { recursive: true, mode: 0o700 });
      const audioFile = join(audioDir(), `${meeting.id}.wav`);
      await updateMeeting(meeting.id, (m) => {
        m.audioFile = audioFile;
      });
      session.capture = await startCapture(binary, audioFile, (await readSettings()).ui.language);
      pipeline.lastError = null;
      // If capture dies on its own, keep what was recorded and process it.
      void session.capture.done.then(async ({ error }) => {
        if (active !== session || session.stopping) return;
        // No error means the user stopped it from the menu bar.
        if (error) pipeline.lastError = `Recording ended unexpectedly: ${error}`;
        await finish(session, longLived(paseo)).catch((e) => console.error(e.message));
      });
      return { id: meeting.id };
    } catch (error) {
      if (active === session) active = null;
      if (session.id) await deleteMeeting(session.id).catch(() => {});
      throw error;
    }
  });

  server.handle(stopRecordingRpc, async (_input, { paseo }) => {
    const session = active;
    if (!session?.capture || session.stopping) throw new Error("No recording is running");
    await finish(session, paseo);
    return { id: session.id };
  });

  server.handle(pauseRecordingRpc, async ({ paused }) => {
    if (!active?.capture || active.stopping) throw new Error("No recording is running");
    await active.capture.setPaused(paused);
    return { paused: active?.capture?.paused ?? paused };
  });

  server.handle(getStatusRpc, () => ({
    recording: active
      ? {
          id: active.id,
          seconds: active.capture?.levels.seconds ?? 0,
          mic: active.capture?.levels.mic ?? 0,
          system: active.capture?.levels.system ?? 0,
          starting: !active.capture,
          paused: active.capture?.paused ?? false,
          micSilent: active.capture?.levels.micSilent ?? false,
          systemSilent: active.capture?.levels.systemSilent ?? false,
        }
      : null,
    jobs: [...pipeline.jobs.values()],
    lastError: pipeline.lastError,
    lastFinishedId: pipeline.lastFinishedId,
  }));

  server.handle(listMeetingsRpc, async ({ query, archived }) => ({
    meetings: (await allMeetings()).flatMap((meeting) => {
      if (meeting.archived !== archived) return [];
      const match = matchMeeting(meeting, query);
      if (!match) return [];
      const { id, startedAt, durationSeconds, stage } = meeting;
      const title = applyNames(meetingTitle(meeting), namesFor(meeting));
      return [{ id, title, startedAt, durationSeconds, stage, participants: participants(meeting), snippet: match.snippet }];
    }),
  }));

  server.handle(getMeetingRpc, async ({ id }) => view(await readMeeting(id)));

  server.handle(renameSpeakerRpc, async ({ id, speaker, name }) => {
    const clean = name.replace(/[\r\n[\]]/g, " ").trim();
    const meeting = await updateMeeting(id, (m) => {
      if (!m.segments.some((s) => s.speaker === speaker)) throw new Error(`Unknown speaker: ${speaker}`);
      if (clean && clean !== speaker) m.speakerNames[speaker] = clean;
      else delete m.speakerNames[speaker];
    });
    return view(meeting);
  });

  server.handle(regenerateSummaryRpc, async ({ id }, { paseo }) => {
    assertIdle(id);
    const meeting = await readMeeting(id);
    if (!meeting.segments.length) throw new Error("This meeting has no transcript");
    await pipeline.enqueue({ id, paseo: longLived(paseo), transcribe: false });
    return { id };
  });

  server.handle(retranscribeRpc, async ({ id }, { paseo }) => {
    assertIdle(id);
    if (!(await readMeeting(id)).audioFile) throw new Error("The audio of this meeting was not kept");
    await pipeline.enqueue({ id, paseo: longLived(paseo), transcribe: true });
    return { id };
  });

  server.handle(archiveMeetingRpc, async ({ id, archived }) => {
    await updateMeeting(id, (m) => {
      m.archived = archived;
    });
    return { id };
  });

  server.handle(setMeetingWorkspaceRpc, async ({ id, workspaceId }) => {
    const meeting = await updateMeeting(id, (m) => {
      m.workspaceId = workspaceId;
    });
    return view(meeting);
  });

  server.handle(listWorkspacesRpc, async (_input, { paseo }) => {
    const { entries } = await paseo.workspaces.list();
    return {
      workspaces: entries.map((w) => ({ id: w.id, name: w.title || w.name, project: w.projectDisplayName ?? "" })),
    };
  });

  server.handle(createWorkspaceRpc, async ({ name }, { paseo }) => {
    // Plugins cannot create workspaces without a folder, so each new one gets its own.
    const path = join(meetingsDir(), "workspaces", slugify(name));
    await mkdir(path, { recursive: true, mode: 0o700 });
    const workspace = await paseo.workspaces.create({ source: { kind: "directory", path }, title: name.trim() });
    return { id: workspace.id };
  });

  server.handle(deleteMeetingRpc, async ({ id }) => {
    assertIdle(id);
    await deleteMeeting(id);
    return { id };
  });

  server.handle(openConversationRpc, async ({ id, workspaceId }, { paseo }) => {
    const meeting = await readMeeting(id);
    const { llm } = await readSettings();
    return { agentId: await openConversation(meeting, paseo, llm.paseoProvider, workspaceId) };
  });

  server.handle(getSettingsRpc, settingsView);

  server.handle(updateSettingsRpc, async ({ settings, secrets }) => {
    for (const name of ["openaiApiKey", "notionToken"] as const) {
      const value = secrets[name];
      if (value !== undefined) await writeSecret(name, value);
    }
    await writeSettings(settings);
    return settingsView();
  });

  server.handle(listAvailableModelsRpc, async () => {
    const paseoDefault = await paseoSpeechDefault();
    return {
      modelsDir: localSpeechDir(),
      models: (await listSttModels()).map((m) => ({ id: m.id, directory: m.directory, family: m.engine.family })),
      paseoDefault: paseoDefault.model,
      paseoLanguage: paseoDefault.language,
    };
  });

  server.handle(exportMeetingRpc, async ({ id, includeTranscript, destinations }) => {
    assertIdle(id);
    const settings = await readSettings();
    const targets = destinations ?? enabledDestinations(settings.output);
    if (!targets.length) throw new Error("Enable at least one export destination in Settings");
    const results = await exportMeetingTo(await readMeeting(id), settings.output, targets, includeTranscript);
    await updateMeeting(id, (m) => {
      m.exports = mergeResults(m.exports, results);
    });
    return { results };
  });

  server.handle(testExportRpc, async ({ destination }) => testDestination(destination, (await readSettings()).output));

  server.handle(permissionsRpc, async ({ request }) => capturePermissions(await ensureCaptureBinary(), request));

  server.addHook("agent.open.before", async ({ request }) => {
    // Background agents include this plugin's own summarizer, which must have no tools.
    if (request.background || !request.capabilities.tools) return;
    return { ...request, tools: [...request.tools, searchMeetingsTool, getTranscriptTool] };
  });

  return async () => {
    pipeline.dispose();
    const session = active;
    active = null;
    // Stop cleanly so the WAV header is final; the meeting is offered for retry on next start.
    if (session?.capture) {
      session.stopping = true;
      await session.capture.stop();
    }
  };
}
