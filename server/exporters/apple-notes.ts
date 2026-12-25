import { execFile } from "node:child_process";
import type { Meeting } from "../../shared/meeting";
import { t } from "../language";
import { applyNames, headerLines, meetingTitle, summarySections, transcriptLines, namesFor } from "../render";
import type { ExportOptions } from "./types";

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Text arrives as arguments, never spliced into the script, so content cannot run as AppleScript. */
const SCRIPT = `on run argv
  set folderName to item 1 of argv
  tell application "Notes"
    if not (exists folder folderName) then make new folder with properties {name:folderName}
    repeat with i from 2 to count of argv
      make new note at folder folderName with properties {body:item i of argv}
    end repeat
  end tell
end run`;

function transcriptHtml(meeting: Meeting): string {
  return transcriptLines(meeting.segments, namesFor(meeting))
    .split("\n")
    .map((line) => `<div>${escapeHtml(line)}</div>`)
    .join("");
}

export function noteBodies(meeting: Meeting, options: ExportOptions): string[] {
  const title = escapeHtml(applyNames(meetingTitle(meeting), namesFor(meeting)));
  const html = [`<h1>${title}</h1>`];
  for (const line of headerLines(meeting)) {
    html.push(`<div>${escapeHtml(line).replace(/\*\*(.+?)\*\*/, "<b>$1</b>")}</div>`);
  }
  if (meeting.summary) {
    for (const section of summarySections(meeting.summary, namesFor(meeting))) {
      html.push(`<div><br></div><h2>${escapeHtml(section.heading)}</h2>`);
      if (section.kind === "paragraph") html.push(...section.items.map((i) => `<div>${escapeHtml(i)}</div>`));
      else {
        const box = section.kind === "tasks" ? "☐ " : "";
        html.push(`<ul>${section.items.map((i) => `<li>${box}${escapeHtml(i)}</li>`).join("")}</ul>`);
      }
    }
  }
  if (!options.includeTranscript) return [html.join("")];
  if (options.output.transcriptPlacement === "separate") {
    return [html.join(""), `<h1>${title} (${t().document.transcript})</h1>${transcriptHtml(meeting)}`];
  }
  return [`${html.join("")}<div><br></div><h2>${t().document.fullTranscript}</h2>${transcriptHtml(meeting)}`];
}

export async function exportToAppleNotes(meeting: Meeting, options: ExportOptions): Promise<string> {
  const folder = options.output.appleNotes.folder.trim() || "Riunioni";
  await new Promise<void>((resolve, reject) => {
    execFile(
      "/usr/bin/osascript",
      ["-e", SCRIPT, folder, ...noteBodies(meeting, options)],
      { timeout: 120_000 },
      (error, _stdout, stderr) =>
        error
          ? reject(new Error(`Apple Notes: ${stderr.trim() || error.message}. Allow Paseo to control Notes under Privacy & Security > Automation.`))
          : resolve(),
    );
  });
  return t().export.note(folder);
}
