import type { Meeting } from "../../shared/meeting";
import { applyNames, meetingTitle, participants, summarySections, headerLines, transcriptLines, namesFor } from "../render";
import { t } from "../language";
import { readSecret } from "../settings";
import type { ExportOptions } from "./types";

const API = "https://api.notion.com/v1";

export function richText(text: string) {
  const parts: { type: "text"; text: { content: string } }[] = [];
  for (let i = 0; i < text.length && parts.length < 100; i += 2000) {
    parts.push({ type: "text", text: { content: text.slice(i, i + 2000) } });
  }
  return parts;
}

const block = (type: string, text: string, extra: object = {}) => ({
  object: "block",
  type,
  [type]: { rich_text: richText(text), ...extra },
});

export function summaryBlocks(meeting: Meeting) {
  const blocks = headerLines(meeting).map((line) => block("paragraph", line.replace(/\*\*/g, "")));
  if (!meeting.summary) return blocks;
  for (const section of summarySections(meeting.summary, namesFor(meeting))) {
    blocks.push(block("heading_2", section.heading));
    for (const item of section.items) {
      if (section.kind === "tasks") blocks.push(block("to_do", item, { checked: false }));
      else blocks.push(block(section.kind === "bullets" ? "bulleted_list_item" : "paragraph", item));
    }
  }
  return blocks;
}

/** Maps the meeting onto whichever title, date and participants properties the database has. */
export function pageProperties(schema: Record<string, { type: string }>, meeting: Meeting) {
  const find = (type: string, names: RegExp) =>
    Object.entries(schema).find(([name, p]) => p.type === type && names.test(name))?.[0];
  const title = Object.entries(schema).find(([, p]) => p.type === "title")?.[0];
  if (!title) throw new Error("The Notion database has no title property");
  const properties: Record<string, unknown> = {
    [title]: { title: richText(applyNames(meetingTitle(meeting), namesFor(meeting))) },
  };
  const date = find("date", /date|data|quando/i) ?? Object.entries(schema).find(([, p]) => p.type === "date")?.[0];
  if (date) properties[date] = { date: { start: meeting.startedAt } };
  const names = participants(meeting);
  const peopleNames = /participant|partecipant|attendee/i;
  const multi = find("multi_select", peopleNames);
  const text = find("rich_text", peopleNames);
  // Notion rejects commas inside option names.
  if (multi) properties[multi] = { multi_select: names.map((name) => ({ name: name.replace(/,/g, " ").slice(0, 100) })) };
  else if (text) properties[text] = { rich_text: richText(names.join(", ")) };
  return properties;
}

async function notion(method: string, path: string, token: string, body?: unknown): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "notion-version": "2022-06-28",
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status === 429 && attempt < 3) {
      const wait = Number(response.headers.get("retry-after") ?? 1);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    if (!response.ok) throw new Error(`Notion ${response.status}: ${(await response.text()).slice(0, 300)}`);
    return response.json();
  }
}

async function appendAll(parent: string, token: string, blocks: unknown[]) {
  for (let i = 0; i < blocks.length; i += 100) {
    await notion("PATCH", `/blocks/${parent}/children`, token, { children: blocks.slice(i, i + 100) });
  }
}

export async function notionCredentials(databaseId: string) {
  const token = await readSecret("notionToken");
  if (!token) throw new Error("Save the Notion integration token first");
  // Accepts a bare id or a database URL.
  const id = databaseId.split("?")[0]!.replace(/-/g, "").match(/[0-9a-f]{32}(?!.*[0-9a-f]{32})/i)?.[0];
  if (!id) throw new Error("The Notion database ID is not valid");
  return { token, id };
}

export async function checkNotion(databaseId: string): Promise<string> {
  const { token, id } = await notionCredentials(databaseId);
  const database = await notion("GET", `/databases/${id}`, token);
  return t().export.database(database.title?.[0]?.plain_text ?? id);
}

export async function exportToNotion(meeting: Meeting, options: ExportOptions): Promise<string> {
  const { token, id } = await notionCredentials(options.output.notion.databaseId);
  const database = await notion("GET", `/databases/${id}`, token);
  const page = await notion("POST", "/pages", token, {
    parent: { database_id: id },
    properties: pageProperties(database.properties, meeting),
  });
  await appendAll(page.id, token, summaryBlocks(meeting));
  if (options.includeTranscript) {
    const lines = transcriptLines(meeting.segments, namesFor(meeting))
      .split("\n")
      .map((line) => block("paragraph", line));
    let target: string;
    if (options.output.transcriptPlacement === "separate") {
      const child = await notion("POST", "/pages", token, {
        parent: { page_id: page.id },
        properties: { title: { title: richText(t().document.fullTranscript) } },
      });
      target = child.id;
    } else {
      const toggle = await notion("PATCH", `/blocks/${page.id}/children`, token, {
        children: [block("toggle", t().document.fullTranscript)],
      });
      target = toggle.results[0].id;
    }
    await appendAll(target, token, lines);
  }
  return page.url as string;
}
