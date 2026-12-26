import { access, constants, mkdir } from "node:fs/promises";
import type { Destination, ExportResult, Meeting } from "../../shared/meeting";
import type { Settings } from "../../shared/settings";
import { t } from "../language";
import { expandPath } from "../paths";
import { exportToAppleNotes } from "./apple-notes";
import { exportToFolder } from "./folder";
import { checkNotion, exportToNotion } from "./notion";
import { postWebhook, webhookPayload } from "./webhook";

export const enabledDestinations = (output: Settings["output"]): Destination[] =>
  (["folder", "appleNotes", "notion", "webhook"] as const).filter((name) => output[name].enabled);

/** Re-running processing must not duplicate notes, pages or webhook calls; the folder file is overwritten. */
export const pendingDestinations = (output: Settings["output"], previous: ExportResult[]): Destination[] =>
  enabledDestinations(output).filter(
    (name) => name === "folder" || !previous.some((r) => r.destination === name && r.ok),
  );

export const mergeResults = (previous: ExportResult[], next: ExportResult[]): ExportResult[] => [
  ...previous.filter((old) => !next.some((r) => r.destination === old.destination)),
  ...next,
];

async function result(destination: Destination, task: () => Promise<string>): Promise<ExportResult> {
  try {
    return { destination, ok: true, detail: await task(), at: new Date().toISOString() };
  } catch (error) {
    return { destination, ok: false, detail: (error as Error).message, at: new Date().toISOString() };
  }
}

export function exportMeetingTo(
  meeting: Meeting,
  output: Settings["output"],
  destinations: Destination[],
  includeTranscript = output.includeTranscriptInExport,
): Promise<ExportResult[]> {
  const options = { output, includeTranscript };
  return Promise.all(
    destinations.map((destination) =>
      result(destination, () => {
        if (destination === "folder") return exportToFolder(meeting, options);
        if (destination === "appleNotes") return exportToAppleNotes(meeting, options);
        if (destination === "notion") return exportToNotion(meeting, options);
        return postWebhook(output.webhook.url, webhookPayload(meeting, options));
      }),
    ),
  );
}

/** Checks a destination. Apple Notes and the webhook receive a clearly labelled test item. */
export function testDestination(destination: Destination, output: Settings["output"]): Promise<ExportResult> {
  return result(destination, async () => {
    if (destination === "folder") {
      if (!output.folder.path.trim()) throw new Error("Set the folder or vault path first");
      const directory = expandPath(output.folder.path);
      await mkdir(directory, { recursive: true });
      await access(directory, constants.W_OK);
      return t().export.writable(directory);
    }
    if (destination === "notion") return checkNotion(output.notion.databaseId);
    const sample: Meeting = {
      id: "2000-01-01T00-00-00",
      startedAt: new Date().toISOString(),
      durationSeconds: 60,
      stage: "done",
      error: null,
      warnings: [],
      segments: [{ start: 0, end: 1, speaker: "Tu", channel: "mic", text: "Test." }],
      speakerNames: {},
      summary: {
        title: t().export.testTitle,
        executiveSummary: t().export.testSummary,
        keyPoints: [t().export.testPoint],
        decisions: [],
        actionItems: [],
      },
      sttModel: null,
      audioFile: null,
      markdownFile: null,
      exports: [],
      archived: false,
      workspaceId: null,
    };
    const options = { output, includeTranscript: false };
    if (destination === "appleNotes") return exportToAppleNotes(sample, options);
    return postWebhook(output.webhook.url, webhookPayload(sample, options));
  });
}
