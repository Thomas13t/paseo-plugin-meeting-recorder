import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Meeting, Segment } from "../shared/meeting";
import { SettingsSchema } from "../shared/settings";

let home: string;
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "meeting-recorder-test-"));
  process.env.PASEO_HOME = home;
});
afterAll(() => rm(home, { recursive: true, force: true }));

const segments: Segment[] = [
  { start: 1, end: 4, speaker: "Tu", channel: "mic", text: "Lanciamo il sito il quindici" },
  { start: 72, end: 75, speaker: "Partecipante 1", channel: "system", text: "Preparo i testi <script>" },
];
const summary = {
  title: "Lancio del sito",
  executiveSummary: "Tu e Partecipante 1 fissano il lancio.",
  keyPoints: ["Grafica"],
  decisions: ["Lancio il 15"],
  actionItems: [{ owner: "Partecipante 1", task: "Preparare i testi" }],
};

async function sampleMeeting(): Promise<Meeting> {
  const { createMeeting, updateMeeting } = await import("../server/store");
  const meeting = await createMeeting(new Date(2026, 0, 2, 10, 30, 0));
  return updateMeeting(meeting.id, (m) => {
    m.segments = segments;
    m.summary = summary;
    m.durationSeconds = 90;
    m.stage = "done";
  });
}

describe("rendering", () => {
  it("formats timestamps and applies names without touching longer ids", async () => {
    const { formatTimestamp, applyNames, transcriptLines } = await import("../server/render");
    expect(formatTimestamp(3672.9)).toBe("01:01:12");
    expect(applyNames("Partecipante 1 e Partecipante 10", { "Partecipante 1": "Anna" })).toBe("Anna e Partecipante 10");
    expect(applyNames("[Tu] Tu devi farlo", { Tu: "Luca" })).toBe("[Luca] Tu devi farlo");
    expect(transcriptLines(segments, {})).toContain("[00:01:12] Partecipante 1: Preparo");
  });
});

describe("echo removal", () => {
  it("drops microphone copies of system speech but keeps real replies", async () => {
    const { removeEcho } = await import("../server/transcript");
    const remote: Segment = { start: 0, end: 5, speaker: "Partecipante 1", channel: "system", text: "Pubblichiamo il sito venerdì prossimo" };
    const echo: Segment = { start: 0.2, end: 5, speaker: "Tu", channel: "mic", text: "pubblichiamo il sito venerdì prossimo" };
    const reply: Segment = { start: 4, end: 7, speaker: "Tu", channel: "mic", text: "preferisco aspettare la settimana dopo" };
    expect(removeEcho([remote, echo, reply])).toEqual([remote, reply]);
  });
});

describe("echo removal on a real speaker recording", () => {
  const line = (channel: "mic" | "system", start: number, end: number, text: string): Segment => ({
    start,
    end,
    channel,
    speaker: channel === "mic" ? "Tu" : "Partecipante 1",
    text,
  });

  it("keeps the user's words when one segment also holds echo", async () => {
    const { removeEcho } = await import("../server/transcript");
    const mixed = line("mic", 1, 9, "Questa frase la dico soltanto io nella stanza. Ciao a tutti, oggi parliamo del budget di gennaio.");
    const remote = line("system", 4, 9, "Ciao a tutti, oggi parliamo del budget di gennaio.");
    expect(removeEcho([mixed, remote])[0]!.text).toBe("Questa frase la dico soltanto io nella stanza.");
  });

  it("drops a garbled echo", async () => {
    const { removeEcho } = await import("../server/transcript");
    const garbled = line("mic", 28, 29, "Perfetto, allora io preparo le grappe petro venì.");
    const remote = line("system", 29, 33, "Perfetto, allora io preparo le grafiche entrovenerdì.");
    expect(removeEcho([garbled, remote])).toEqual([remote]);
  });

  it("leaves the same words said at another time", async () => {
    const { removeEcho } = await import("../server/transcript");
    const later = line("mic", 60, 63, "Perfetto, allora io preparo le grafiche.");
    const remote = line("system", 29, 33, "Perfetto, allora io preparo le grafiche.");
    expect(removeEcho([remote, later])).toHaveLength(2);
  });
});

describe("model download consent", () => {
  it("downloads nothing until the user allows it", async () => {
    const { ensureDiarizationModels } = await import("../server/models");
    await expect(ensureDiarizationModels(false)).rejects.toThrow("Allow the model download");
  });
});

describe("speech model detection", () => {
  it("recognizes engines from file names and ignores TTS", async () => {
    const { detectEngine, modelIdFromDirectory } = await import("../server/models");
    expect(detectEngine("x", ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"])?.family).toBe("transducer");
    expect(detectEngine("x", ["base-encoder.int8.onnx", "base-decoder.int8.onnx", "base-tokens.txt"])?.family).toBe("whisper");
    expect(detectEngine("kokoro-en-v0_19", ["model.onnx", "tokens.txt", "voices.bin"])).toBeNull();
    expect(modelIdFromDirectory("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8")).toBe("parakeet-tdt-0.6b-v3-int8");
  });
});

describe("summary", () => {
  it("parses fenced JSON and normalizes action items", async () => {
    const { parseSummary } = await import("../server/summary");
    const parsed = parseSummary('```json\n{"title":"T","executiveSummary":"E","actionItems":["Fare X",{"owner":"[Tu]","task":"Y"}]}\n```');
    expect(parsed.actionItems).toEqual([
      { owner: "Da assegnare", task: "Fare X" },
      { owner: "Tu", task: "Y" },
    ]);
    expect(parsed.decisions).toEqual([]);
  });

  it("retries an invalid reply and summarizes long meetings in chunks", async () => {
    const { summarize, chunkText } = await import("../server/summary");
    const long = Array.from({ length: 2000 }, (_, i) => `[00:00:00] Tu: riga ${i} di prova`).join("\n");
    const chunks = chunkText(long).length;
    expect(chunks).toBeGreaterThan(1);
    let calls = 0;
    const result = await summarize(long, "", async () =>
      ++calls === 1 ? "non è json" : '{"title":"T","executiveSummary":"E"}',
    );
    expect(result.title).toBe("T");
    expect(calls).toBe(chunks + 2); // one retry, then the merge
  });
});

describe("store and exports", () => {
  it("writes a master file with summary first and transcript last, then finds it", async () => {
    const meeting = await sampleMeeting();
    expect(meeting.markdownFile).toMatch(/2026-01-02T10-30-00-lancio-del-sito\.md$/);
    const markdown = await readFile(meeting.markdownFile!, "utf8");
    expect(markdown.indexOf("## Executive Summary")).toBeLessThan(markdown.indexOf("## Full transcript"));
    expect(markdown).toContain("- [ ] [Participant 1] Preparare i testi");
    const { matchMeeting, readMeeting } = await import("../server/store");
    expect(matchMeeting(meeting, "quindici lancio")?.snippet).toBeTruthy();
    expect(matchMeeting(meeting, "inesistente")).toBeNull();
    await expect(readMeeting("../../etc/passwd")).rejects.toThrow("Invalid meeting id");
  });

  it("exports to a folder with frontmatter, honoring the transcript options", async () => {
    const { exportMeetingTo } = await import("../server/exporters");
    const meeting = await sampleMeeting();
    const vault = join(home, "vault");
    const output = SettingsSchema.parse({ output: { folder: { enabled: true, path: vault } } }).output;
    const [plain] = await exportMeetingTo(meeting, output, ["folder"]);
    expect(plain!.ok).toBe(true);
    const content = await readFile(plain!.detail, "utf8");
    expect(content).toMatch(/^---\nmeeting_id: /);
    expect(content).toContain("  - meeting");
    expect(content).not.toContain("Full transcript");

    await exportMeetingTo(meeting, { ...output, transcriptPlacement: "separate" }, ["folder"], true);
    expect((await readdir(vault)).filter((f) => f.endsWith("-transcript.md"))).toHaveLength(1);
    await exportMeetingTo(meeting, output, ["folder"], true);
    const files = await readdir(vault);
    expect(files).toHaveLength(1);
    const inline = await readFile(join(vault, files[0]!), "utf8");
    expect(inline).toContain("<details><summary>Full transcript</summary>");
    expect(inline).toContain("&lt;script>");
  });

  it("posts the webhook payload and reports failures", async () => {
    const { exportMeetingTo } = await import("../server/exporters");
    const received: any[] = [];
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        received.push(JSON.parse(body));
        response.statusCode = received.length === 1 ? 200 : 500;
        response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const meeting = await sampleMeeting();
    const output = SettingsSchema.parse({ output: { webhook: { enabled: true, url: `http://127.0.0.1:${port}` } } }).output;
    const [ok] = await exportMeetingTo(meeting, output, ["webhook"]);
    const [failed] = await exportMeetingTo(meeting, output, ["webhook"], true);
    server.close();
    expect(ok!.ok).toBe(true);
    expect(failed!.ok).toBe(false);
    expect(received[0]).toMatchObject({ title: "Lancio del sito", actionItems: [{ owner: "Participant 1", task: "Preparare i testi" }] });
    expect(received[0].transcript).toBeUndefined();
    expect(received[1].transcript).toContain("Lanciamo il sito");
  });

  it("builds Notion blocks and Apple Notes HTML safely", async () => {
    const { pageProperties, summaryBlocks, richText } = await import("../server/exporters/notion");
    const { noteBodies } = await import("../server/exporters/apple-notes");
    const meeting = await sampleMeeting();
    const properties = pageProperties(
      { Nome: { type: "title" }, Data: { type: "date" }, Partecipanti: { type: "multi_select" } },
      meeting,
    );
    expect(Object.keys(properties)).toEqual(["Nome", "Data", "Partecipanti"]);
    expect(summaryBlocks(meeting).some((b) => b.type === "to_do")).toBe(true);
    expect(richText("x".repeat(4500))).toHaveLength(3);
    const output = SettingsSchema.parse({}).output;
    const [body] = noteBodies(meeting, { output, includeTranscript: true });
    expect(body).toContain("&lt;script&gt;");
    expect(body).not.toContain("<script>");
  });
});

describe("pipeline", () => {
  it("summarizes through Ollama, exports automatically and marks interrupted work", async () => {
    const { Pipeline } = await import("../server/pipeline");
    const { writeSettings } = await import("../server/settings");
    const { createMeeting, readMeeting } = await import("../server/store");
    const ollama = createServer((_request, response) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ message: { content: JSON.stringify(summary) } }));
    });
    await new Promise<void>((resolve) => ollama.listen(0, "127.0.0.1", resolve));
    const { port } = ollama.address() as { port: number };
    const vault = join(home, "auto-vault");
    await writeSettings(
      SettingsSchema.parse({
        llm: { provider: "ollama", ollamaUrl: `http://127.0.0.1:${port}` },
        output: { folder: { enabled: true, path: vault } },
      }),
    );
    const meeting = await sampleMeeting();
    const stuck = await createMeeting(new Date(2026, 1, 1));
    const pipeline = new Pipeline();
    await pipeline.enqueue({ id: meeting.id, paseo: {} as never, transcribe: false });
    while (pipeline.isBusy(meeting.id)) await new Promise((resolve) => setTimeout(resolve, 20));
    ollama.close();
    const done = await readMeeting(meeting.id);
    expect(done.stage).toBe("done");
    expect(done.exports).toMatchObject([{ destination: "folder", ok: true }]);
    expect(await readdir(vault)).toHaveLength(1);
    await pipeline.enqueue({ id: meeting.id, paseo: {} as never, transcribe: false }).catch(() => {});
    const { pendingDestinations } = await import("../server/exporters");
    const enabled = SettingsSchema.parse({ output: { folder: { enabled: true }, notion: { enabled: true } } }).output;
    const ok = { ok: true, detail: "", at: "" };
    expect(pendingDestinations(enabled, [{ destination: "notion", ...ok }])).toEqual(["folder"]);
    while (pipeline.isBusy(meeting.id)) await new Promise((resolve) => setTimeout(resolve, 20));
    await pipeline.recover();
    expect((await readMeeting(stuck.id)).stage).toBe("error");
  });
});

describe("plugin contracts", () => {
  it("define every RPC (the SDK rejects invalid method names at load time)", async () => {
    const contracts = await import("../shared/rpc");
    expect(contracts.startRecordingRpc.name).toBe("start_recording");
  });
});

describe("plugin language", () => {
  it("is English by default and renders in Italian when chosen", async () => {
    const { setLanguage } = await import("../server/language");
    const { masterMarkdown } = await import("../server/render");
    expect(SettingsSchema.parse({}).ui.language).toBe("en");
    const meeting = await sampleMeeting();
    setLanguage("it");
    const italian = masterMarkdown(meeting);
    setLanguage("en");
    expect(italian).toContain("## Punti Chiave Discussi");
    expect(italian).toContain("[00:00:01] Tu:");
    const english = masterMarkdown(meeting);
    expect(english).toContain("## Key Points");
    expect(english).toContain("[00:00:01] You:");
    expect(english).toContain("[Participant 1] Preparare i testi");
  });
});

describe("archiving", () => {
  it("keeps older meetings visible and remembers the archived flag", async () => {
    const { MeetingSchema } = await import("../shared/meeting");
    const { updateMeeting, readMeeting } = await import("../server/store");
    const meeting = await sampleMeeting();
    const { archived, ...older } = meeting;
    expect(MeetingSchema.parse(older).archived).toBe(false);
    await updateMeeting(meeting.id, (m) => {
      m.archived = true;
    });
    expect((await readMeeting(meeting.id)).archived).toBe(true);
  });
});

describe("agent access", () => {
  it("limits tools to the chosen scope, keeping meetings handed to an agent readable", async () => {
    const { canRead, MEETING_METADATA_KEY } = await import("../server/access");
    const meeting = { id: "m1", workspaceId: "wks_a" };
    const unassigned = { id: "m2", workspaceId: null };
    const agent = { workspaceId: "wks_b" };
    expect(canRead(meeting, "all", agent)).toBe(true);
    expect(canRead(meeting, "workspace", agent)).toBe(false);
    expect(canRead(meeting, "workspace", { workspaceId: "wks_a" })).toBe(true);
    expect(canRead(unassigned, "workspace", { workspaceId: null })).toBe(false);
    expect(canRead(meeting, "off", { workspaceId: "wks_a" })).toBe(false);
    expect(canRead(meeting, "off", { workspaceId: null, metadata: { [MEETING_METADATA_KEY]: "m1" } })).toBe(true);
  });
});
