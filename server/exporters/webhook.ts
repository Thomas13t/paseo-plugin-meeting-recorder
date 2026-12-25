import type { Meeting } from "../../shared/meeting";
import { applyNames, displayName, meetingTitle, participants, summaryMarkdown, transcriptLines, namesFor } from "../render";
import type { ExportOptions } from "./types";

export function webhookPayload(meeting: Meeting, options: ExportOptions) {
  const names = namesFor(meeting);
  return {
    title: applyNames(meetingTitle(meeting), names),
    summary: summaryMarkdown(meeting),
    actionItems: (meeting.summary?.actionItems ?? []).map((item) => ({
      owner: displayName(item.owner, names),
      task: applyNames(item.task, names),
    })),
    ...(options.includeTranscript ? { transcript: transcriptLines(meeting.segments, names) } : {}),
    metadata: {
      id: meeting.id,
      startedAt: meeting.startedAt,
      durationSeconds: Math.round(meeting.durationSeconds),
      participants: participants(meeting),
    },
  };
}

export async function postWebhook(url: string, payload: unknown): Promise<string> {
  if (!/^https?:\/\//i.test(url.trim())) throw new Error("The webhook URL must start with http:// or https://");
  const response = await fetch(url.trim(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Webhook answered HTTP ${response.status}`);
  return `HTTP ${response.status}`;
}
