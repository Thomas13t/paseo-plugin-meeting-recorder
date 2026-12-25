import type { Meeting, Segment, Summary } from "../shared/meeting";
import { t } from "./language";

export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function slugify(title: string): string {
  return (
    title
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "") || "riunione"
  );
}

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces canonical speaker ids with the names the user gave them, in one pass. */
export function applyNames(text: string, names: Record<string, string>): string {
  const ids = Object.keys(names).filter((id) => names[id]);
  if (!ids.length) return text;
  // "Tu" is also an ordinary Italian word: only replace it where it stands for the speaker.
  const pattern = ids
    .map((id) => (id === "Tu" ? "\\bTu(?=\\]|$|:)" : `${escapePattern(id)}(?!\\d)`))
    .join("|");
  return text.replace(new RegExp(pattern, "g"), (match) => names[match] ?? match);
}

export const displayName = (speaker: string, names: Record<string, string>) => names[speaker] || speaker;

export function speakers(meeting: Pick<Meeting, "segments">): string[] {
  return [...new Set(meeting.segments.map((segment) => segment.speaker))].sort((a, b) =>
    a === "Tu" ? -1 : b === "Tu" ? 1 : a.localeCompare(b, "it", { numeric: true }),
  );
}

/** The user's names, with default labels in the plugin language for everyone else. */
export function namesFor(meeting: Pick<Meeting, "segments" | "speakerNames">): Record<string, string> {
  return Object.fromEntries(
    speakers(meeting).map((id) => [id, meeting.speakerNames[id] || t().speaker(id)]),
  );
}

export const participants = (meeting: Pick<Meeting, "segments" | "speakerNames">) =>
  speakers(meeting).map((speaker) => displayName(speaker, namesFor(meeting)));

export function transcriptLines(segments: Segment[], names: Record<string, string>): string {
  return segments
    .map((s) => `[${formatTimestamp(s.start)}] ${displayName(s.speaker, names)}: ${s.text}`)
    .join("\n");
}

export function meetingTitle(meeting: Pick<Meeting, "summary" | "startedAt">): string {
  return meeting.summary?.title || t().document.meetingOn(formatDate(meeting.startedAt));
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (seconds < 60) return `${Math.round(seconds)} s`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export interface SummarySection {
  heading: string;
  kind: "paragraph" | "bullets" | "tasks";
  items: string[];
}

/** The summary as named sections with speaker names applied, shared by every output format. */
export function summarySections(summary: Summary, names: Record<string, string>): SummarySection[] {
  const named = (text: string) => applyNames(text, names);
  const list = (items: string[], empty: string) => (items.length ? items.map(named) : [empty]);
  return [
    { heading: t().document.executive, kind: "paragraph", items: [named(summary.executiveSummary)] },
    { heading: t().document.keyPoints, kind: "bullets", items: list(summary.keyPoints, t().document.none) },
    { heading: t().document.decisions, kind: "bullets", items: list(summary.decisions, t().document.noDecisions) },
    summary.actionItems.length
      ? {
          heading: t().document.actions,
          kind: "tasks",
          items: summary.actionItems.map((item) => `[${displayName(item.owner, names)}] ${named(item.task)}`),
        }
      : { heading: t().document.actions, kind: "bullets", items: [t().document.noActions] },
  ];
}

export function headerLines(meeting: Meeting): string[] {
  return [
    `**${t().document.date}:** ${formatDate(meeting.startedAt)}`,
    `**${t().document.duration}:** ${formatDuration(meeting.durationSeconds)}`,
    `**${t().document.participants}:** ${participants(meeting).join(", ") || t().document.noParticipants}`,
  ];
}

/** Title, metadata and structured summary: the primary output. */
export function summaryMarkdown(meeting: Meeting): string {
  const names = namesFor(meeting);
  const parts = [`# ${applyNames(meetingTitle(meeting), names)}`, headerLines(meeting).join("  \n")];
  if (!meeting.summary) {
    parts.push(`_${t().document.noSummary}_`);
    return parts.join("\n\n");
  }
  for (const section of summarySections(meeting.summary, names)) {
    const prefix = section.kind === "tasks" ? "- [ ] " : section.kind === "bullets" ? "- " : "";
    parts.push(`## ${section.heading}`, section.items.map((item) => prefix + item).join("\n"));
  }
  return parts.join("\n\n");
}

export function collapsedTranscript(meeting: Meeting): string {
  const lines = transcriptLines(meeting.segments, namesFor(meeting)).replaceAll("<", "&lt;");
  return `<details><summary>${t().document.fullTranscript}</summary>\n\n${lines.split("\n").join("  \n")}\n\n</details>`;
}

/** The master file always holds the summary first and the full transcript last. */
export function masterMarkdown(meeting: Meeting): string {
  const transcript = transcriptLines(meeting.segments, namesFor(meeting));
  return `${summaryMarkdown(meeting)}\n\n## ${t().document.fullTranscript}\n\n${transcript.split("\n").join("  \n") || `_${t().document.noSpeech}_`}\n`;
}

export function frontmatter(meeting: Meeting): string {
  const list = participants(meeting).map((name) => `  - ${JSON.stringify(name)}`);
  return [
    "---",
    `title: ${JSON.stringify(applyNames(meetingTitle(meeting), namesFor(meeting)))}`,
    `date: ${meeting.startedAt}`,
    `duration: ${JSON.stringify(formatDuration(meeting.durationSeconds))}`,
    list.length ? `participants:\n${list.join("\n")}` : "participants: []",
    "tags:",
    "  - meeting",
    "---",
  ].join("\n");
}
