import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { PASEO_DEFAULT_MODEL } from "../shared/settings";
import { dataDir, localSpeechDir, paseoHome } from "./paths";

export type Engine =
  | { family: "transducer"; encoder: string; decoder: string; joiner: string; tokens: string }
  | { family: "whisper"; encoder: string; decoder: string; tokens: string }
  | { family: "sense_voice"; model: string; tokens: string }
  | { family: "nemo_ctc"; model: string; tokens: string }
  | { family: "dolphin"; model: string; tokens: string };

export interface SttModel {
  id: string;
  directory: string;
  path: string;
  engine: Engine;
}

/** Recognizes a speech-to-text model from the files in its directory. TTS models return null. */
export function detectEngine(directoryName: string, files: string[]): Engine | null {
  const pick = (pattern: RegExp) => {
    const matches = files.filter((file) => pattern.test(file));
    return matches.find((file) => file.includes("int8")) ?? matches[0];
  };
  const tokens = pick(/tokens\.txt$/);
  if (!tokens) return null;
  const encoder = pick(/encoder.*\.onnx$/);
  const decoder = pick(/decoder.*\.onnx$/);
  const joiner = pick(/joiner.*\.onnx$/);
  if (encoder && decoder && joiner) return { family: "transducer", encoder, decoder, joiner, tokens };
  if (encoder && decoder) return { family: "whisper", encoder, decoder, tokens };
  const model = pick(/^model.*\.onnx$/);
  if (!model) return null;
  const name = directoryName.toLowerCase();
  if (name.includes("sense-voice") || name.includes("sensevoice")) return { family: "sense_voice", model, tokens };
  if (name.includes("dolphin")) return { family: "dolphin", model, tokens };
  if (name.includes("ctc")) return { family: "nemo_ctc", model, tokens };
  return null;
}

export const modelIdFromDirectory = (directory: string) => directory.replace(/^sherpa-onnx-(nemo-)?/, "");

export async function listSttModels(root = localSpeechDir()): Promise<SttModel[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const models: SttModel[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const path = join(root, entry.name);
    const engine = detectEngine(entry.name, await readdir(path));
    if (engine) models.push({ id: modelIdFromDirectory(entry.name), directory: entry.name, path, engine });
  }
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

/** The model and language Paseo uses for dictation, from `config.json`. */
export async function paseoSpeechDefault(): Promise<{ model: string | null; language: string | null }> {
  try {
    const config = JSON.parse(await readFile(join(paseoHome(), "config.json"), "utf8"));
    const stt = config?.features?.dictation?.stt;
    return {
      model: stt?.provider === "local" && typeof stt.model === "string" ? stt.model : null,
      language: typeof stt?.language === "string" ? stt.language : null,
    };
  } catch {
    return { model: null, language: null };
  }
}

export async function resolveSttModel(selected: string): Promise<SttModel> {
  const models = await listSttModels();
  if (models.length === 0) {
    throw new Error(
      `No speech-to-text model found in ${localSpeechDir()}. Download one in Paseo under Settings > Speech.`,
    );
  }
  const preferred = selected === PASEO_DEFAULT_MODEL ? (await paseoSpeechDefault()).model : selected;
  const match = models.find((model) => model.id === preferred || model.directory === preferred);
  if (match) return match;
  if (selected !== PASEO_DEFAULT_MODEL) throw new Error(`Speech model "${selected}" is not downloaded`);
  return models.find((model) => model.id.includes("parakeet-tdt-0.6b-v3")) ?? models[0]!;
}

const RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download";

export const VAD_ASSET = {
  file: "silero_vad.onnx",
  url: `${RELEASES}/asr-models/silero_vad.onnx`,
  sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
};
export const SEGMENTATION_ASSET = {
  file: "sherpa-onnx-pyannote-segmentation-3-0.tar.bz2",
  url: `${RELEASES}/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2`,
  sha256: "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488",
};
export const EMBEDDING_ASSET = {
  file: "nemo_en_titanet_small.onnx",
  url: `${RELEASES}/speaker-recongition-models/nemo_en_titanet_small.onnx`,
  sha256: "ad4a1802485d8b34c722d2a9d04249662f2ece5d28a7a039063ca22f515a789e",
};

async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function download(asset: { file: string; url: string; sha256: string }, directory: string): Promise<string> {
  const target = join(directory, asset.file);
  if (existsSync(target) && (await sha256(target)) === asset.sha256) return target;
  const response = await fetch(asset.url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}): ${asset.url}`);
  const temporary = `${target}.part`;
  await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), createWriteStream(temporary));
  if ((await sha256(temporary)) !== asset.sha256) {
    await rm(temporary, { force: true });
    throw new Error(`Checksum mismatch for ${asset.url}`);
  }
  await rename(temporary, target);
  return target;
}

const CONSENT = "Allow the model download in Settings > Speech-to-text.";

const assetsDir = () => join(dataDir(), "models");

/** Silero VAD ships inside Paseo; it is copied out because native code cannot read an app archive. */
export async function ensureVadModel(paseoModules: string, allowDownload: boolean): Promise<string> {
  const directory = assetsDir();
  await mkdir(directory, { recursive: true });
  const target = join(directory, VAD_ASSET.file);
  if (existsSync(target)) return target;
  const bundled = join(
    paseoModules,
    "@getpaseo/server/dist/server/server/speech/providers/local/sherpa/assets/silero_vad.onnx",
  );
  try {
    await writeFile(target, await readFile(bundled));
    return target;
  } catch {
    if (!allowDownload) throw new Error(`Voice detection model missing. ${CONSENT}`);
    return download(VAD_ASSET, directory);
  }
}

/** Paseo has no diarization models, so these two (about 45 MB) are downloaded once, with consent. */
export async function ensureDiarizationModels(allowDownload: boolean): Promise<{ segmentation: string; embedding: string }> {
  const directory = assetsDir();
  await mkdir(directory, { recursive: true });
  const segmentation = join(directory, "sherpa-onnx-pyannote-segmentation-3-0", "model.onnx");
  const present = existsSync(segmentation) && existsSync(join(directory, EMBEDDING_ASSET.file));
  if (!present && !allowDownload) throw new Error(CONSENT);
  if (!existsSync(segmentation)) {
    const archive = await download(SEGMENTATION_ASSET, directory);
    await promisify(execFile)("/usr/bin/tar", ["-xjf", archive, "-C", directory]);
    await rm(archive, { force: true });
  }
  return { segmentation, embedding: await download(EMBEDDING_ASSET, directory) };
}
