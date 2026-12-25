import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import type { Segment } from "../shared/meeting";
import type { Settings } from "../shared/settings";
import { ensureDiarizationModels, ensureVadModel, paseoSpeechDefault, resolveSttModel } from "./models";
import { ensureWorker, paseoModules } from "./native";
import { dataDir } from "./paths";
import { removeEcho } from "./transcript";

export interface Transcription {
  segments: Segment[];
  warnings: string[];
  durationSeconds: number;
  model: string;
}

export async function transcribeFile(
  wav: string,
  settings: Settings["stt"],
  onProgress: (progress: number, detail: string) => void,
  signal: AbortSignal,
): Promise<Transcription> {
  const model = await resolveSttModel(settings.model);
  const modules = await paseoModules();
  const warnings: string[] = [];
  const vadModel = await ensureVadModel(modules, settings.allowModelDownload);
  let diarization: { segmentation: string; embedding: string; threshold: number } | null = null;
  if (settings.diarization) {
    onProgress(0, "Preparazione dei modelli per il riconoscimento dei parlanti");
    try {
      diarization = { ...(await ensureDiarizationModels(settings.allowModelDownload)), threshold: 0.7 };
    } catch (error) {
      warnings.push(`Speaker recognition is unavailable: ${(error as Error).message}`);
    }
  }
  const { language } = await paseoSpeechDefault();
  const { family, ...files } = model.engine;
  const job = {
    wav,
    sherpaPath: join(modules, "sherpa-onnx-node"),
    vadModel,
    engine: {
      family,
      files: Object.fromEntries(Object.entries(files).map(([key, file]) => [key, join(model.path, file)])),
    },
    language: settings.language === "auto" ? (language ?? "auto") : settings.language,
    threads: Math.max(1, Math.min(4, availableParallelism() - 2)),
    diarization,
  };
  const jobFile = join(dataDir(), `job-${process.pid}-${Date.now()}.json`);
  await writeFile(jobFile, JSON.stringify(job), { mode: 0o600 });
  try {
    const result = await runWorker(await ensureWorker(), jobFile, onProgress, signal);
    return {
      segments: removeEcho(result.segments),
      warnings: [...warnings, ...result.warnings],
      durationSeconds: result.durationSeconds,
      model: model.id,
    };
  } finally {
    await rm(jobFile, { force: true });
  }
}

async function runWorker(
  worker: string,
  jobFile: string,
  onProgress: (progress: number, detail: string) => void,
  signal: AbortSignal,
): Promise<Omit<Transcription, "model">> {
  const child = spawnProcess(process.execPath, [worker, jobFile], {
    stdio: "pipe",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  }) as ChildProcessWithoutNullStreams;
  const abort = () => void terminateProcess(child, "SIGKILL");
  signal.addEventListener("abort", abort);
  let result: Omit<Transcription, "model"> | null = null;
  let failure = "";
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000);
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (!line.startsWith("{")) return;
    const message = JSON.parse(line);
    if (message.type === "progress") onProgress(message.progress, message.detail);
    if (message.type === "result") result = message;
    if (message.type === "error") failure = message.message;
  });
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    if (signal.aborted) throw new Error("Transcription was interrupted");
    if (!result) throw new Error(`Transcription failed: ${failure || stderr.trim() || `exit code ${code}`}`);
    return result;
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
