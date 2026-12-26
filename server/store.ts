import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Meeting, MeetingSchema } from "../shared/meeting";
import { meetingsDir } from "./paths";
import { masterMarkdown, meetingTitle, participants, slugify, transcriptLines, namesFor } from "./render";

const ID_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(-\d+)?$/;
const locks = new Map<string, Promise<unknown>>();

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) throw new Error(`Invalid meeting id: ${id}`);
}

/** Serializes read-modify-write cycles of one meeting. */
function locked<T>(id: string, task: () => Promise<T>): Promise<T> {
  const next = (locks.get(id) ?? Promise.resolve()).then(task, task);
  locks.set(id, next.catch(() => {}));
  return next;
}

async function writeAtomic(path: string, content: string): Promise<void> {
  await writeFile(`${path}.tmp`, content, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

const sidecar = (id: string) => join(meetingsDir(), `${id}.json`);

async function persist(meeting: Meeting): Promise<Meeting> {
  const previous = meeting.markdownFile;
  // The master file appears once there is something to put in it.
  if (meeting.segments.length || meeting.summary || meeting.stage === "done") {
    meeting.markdownFile = join(meetingsDir(), `${meeting.id}-${slugify(meetingTitle(meeting))}.md`);
    await writeAtomic(meeting.markdownFile, masterMarkdown(meeting));
    if (previous && previous !== meeting.markdownFile) await rm(previous, { force: true });
  }
  await writeAtomic(sidecar(meeting.id), JSON.stringify(meeting, null, 2));
  return meeting;
}

export async function createMeeting(now = new Date(), workspaceId: string | null = null): Promise<Meeting> {
  await mkdir(meetingsDir(), { recursive: true, mode: 0o700 });
  const two = (n: number) => String(n).padStart(2, "0");
  const base = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}T${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}`;
  const existing = await readdir(meetingsDir());
  let id = base;
  for (let n = 2; existing.includes(`${id}.json`); n++) id = `${base}-${n}`;
  return persist({
    id,
    startedAt: now.toISOString(),
    durationSeconds: 0,
    stage: "recording",
    error: null,
    warnings: [],
    segments: [],
    speakerNames: {},
    summary: null,
    sttModel: null,
    audioFile: null,
    markdownFile: null,
    exports: [],
    archived: false,
    workspaceId,
  });
}

export async function readMeeting(id: string): Promise<Meeting> {
  assertId(id);
  const raw = await readFile(sidecar(id), "utf8").catch(() => {
    throw new Error(`Meeting not found: ${id}`);
  });
  return MeetingSchema.parse(JSON.parse(raw));
}

export function updateMeeting(id: string, change: (meeting: Meeting) => void): Promise<Meeting> {
  return locked(id, async () => {
    const meeting = await readMeeting(id);
    change(meeting);
    return persist(meeting);
  });
}

export function deleteMeeting(id: string): Promise<void> {
  return locked(id, async () => {
    const meeting = await readMeeting(id);
    for (const file of [meeting.markdownFile, meeting.audioFile, sidecar(id)]) {
      if (file) await rm(file, { force: true });
    }
  });
}

export async function allMeetings(): Promise<Meeting[]> {
  const files = await readdir(meetingsDir()).catch(() => [] as string[]);
  const ids = files.filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((id) => ID_PATTERN.test(id));
  const meetings = await Promise.all(ids.map((id) => readMeeting(id).catch(() => null)));
  return meetings.filter((m): m is Meeting => m !== null).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** Every term of the query must appear somewhere in the meeting. */
export function matchMeeting(meeting: Meeting, query: string): { snippet: string } | null {
  const summary = meeting.summary;
  const text = [
    meetingTitle(meeting),
    participants(meeting).join(", "),
    meeting.startedAt.slice(0, 10),
    summary ? [summary.executiveSummary, ...summary.keyPoints, ...summary.decisions].join("\n") : "",
    summary ? summary.actionItems.map((a) => `${a.owner}: ${a.task}`).join("\n") : "",
    transcriptLines(meeting.segments, namesFor(meeting)),
  ].join("\n");
  const haystack = fold(text);
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.every((term) => haystack.includes(term))) return null;
  if (!terms.length) return { snippet: summary?.executiveSummary.slice(0, 200) ?? "" };
  const line = text.split("\n").find((candidate) => terms.some((term) => fold(candidate).includes(term)));
  return { snippet: (line ?? "").slice(0, 200) };
}
