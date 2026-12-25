import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Meeting } from "../../shared/meeting";
import { t } from "../language";
import { expandPath } from "../paths";
import { collapsedTranscript, frontmatter, meetingTitle, slugify, summaryMarkdown, transcriptLines, namesFor } from "../render";
import type { ExportOptions } from "./types";

export async function exportToFolder(meeting: Meeting, options: ExportOptions): Promise<string> {
  const { folder } = options.output;
  if (!folder.path.trim()) throw new Error("Set the folder or vault path first");
  const directory = expandPath(folder.path);
  await mkdir(directory, { recursive: true });
  const base = `${meeting.id.slice(0, 10)}-${slugify(meetingTitle(meeting))}-${meeting.id.slice(11)}`;
  const separate = options.includeTranscript && options.output.transcriptPlacement === "separate";

  let body = summaryMarkdown(meeting);
  if (options.includeTranscript) {
    body += separate
      ? `\n\n[${t().document.fullTranscript}](<${base}-transcript.md>)`
      : `\n\n${collapsedTranscript(meeting)}`;
  }
  // A changed title changes the file name: remove the files this meeting exported before.
  const marker = `meeting_id: ${meeting.id}`;
  for (const file of await readdir(directory)) {
    if (!file.startsWith(meeting.id.slice(0, 10)) || !file.endsWith(".md")) continue;
    const content = await readFile(join(directory, file), "utf8").catch(() => "");
    if (content.includes(`\n${marker}\n`)) await rm(join(directory, file), { force: true });
  }
  const header = frontmatter(meeting).replace("---\n", `---\n${marker}\n`);
  const target = join(directory, `${base}.md`);
  await writeFile(target, `${header}\n\n${body}\n`);
  if (separate) {
    const transcript = transcriptLines(meeting.segments, namesFor(meeting)).split("\n").join("  \n");
    await writeFile(
      join(directory, `${base}-transcript.md`),
      `---\n${marker}\ntags:\n  - meeting\n---\n\n# ${t().document.transcript}\n\n${transcript}\n`,
    );
  }
  return target;
}
