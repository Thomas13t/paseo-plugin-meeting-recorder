import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import { CAPTURE_PLIST, CAPTURE_SWIFT, TRANSCRIBE_WORKER } from "./embedded.generated";
import { dataDir, paseoHome, PLUGIN_ID } from "./paths";

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);

/** The installed plugin folder, looked up in Paseo's config by manifest id. */
export async function pluginDirectory(): Promise<string | null> {
  try {
    const config = JSON.parse(await readFile(join(paseoHome(), "config.json"), "utf8"));
    const entries = Object.entries((config.plugins ?? {}) as Record<string, { path?: string }>);
    entries.sort(([a]) => (a === PLUGIN_ID ? -1 : 1));
    for (const [, entry] of entries) {
      if (!entry.path) continue;
      try {
        const manifest = JSON.parse(await readFile(join(entry.path, "paseo-plugin.json"), "utf8"));
        if (manifest.id === PLUGIN_ID) return entry.path;
      } catch {
        // Not a readable plugin folder.
      }
    }
  } catch {
    // No config file: fall back to compiling into the data directory.
  }
  return null;
}

let compiling: Promise<string> | null = null;

/** The prebuilt `bin/audio-capture`, or one compiled from the embedded source on first use. */
export async function ensureCaptureBinary(): Promise<string> {
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    throw new Error("Meeting Recorder requires macOS on Apple Silicon");
  }
  const directory = await pluginDirectory();
  if (directory) {
    const prebuilt = join(directory, "bin", "audio-capture");
    const source = await readFile(join(directory, "native", "audio-capture.swift"), "utf8").catch(() => null);
    // A prebuilt binary is only used while its source still matches this bundle.
    if (existsSync(prebuilt) && (source === null || source === CAPTURE_SWIFT)) return prebuilt;
  }
  compiling ??= compile().finally(() => {
    compiling = null;
  });
  return compiling;
}

async function compile(): Promise<string> {
  const build = join(dataDir(), "bin");
  const binary = join(build, `audio-capture-${hash(CAPTURE_SWIFT + CAPTURE_PLIST)}`);
  if (existsSync(binary)) return binary;
  await mkdir(build, { recursive: true });
  const source = join(build, "audio-capture.swift");
  const plist = join(build, "Info.plist");
  await writeFile(source, CAPTURE_SWIFT);
  await writeFile(plist, CAPTURE_PLIST);
  const temporary = `${binary}.tmp`;
  try {
    await execCommand(
      "/usr/bin/xcrun",
      [
        "swiftc", source, "-O", "-target", "arm64-apple-macos13.0",
        "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", plist,
        "-o", temporary,
      ],
      { timeout: 600_000 },
    );
  } catch (error) {
    throw new Error(
      `Could not compile audio-capture. Install the Xcode Command Line Tools (xcode-select --install). ${(error as Error).message}`,
    );
  }
  await execCommand("/usr/bin/codesign", ["--force", "--sign", "-", temporary]);
  await rename(temporary, binary);
  return binary;
}

/** The `node_modules` of the running Paseo daemon, which ships sherpa-onnx. */
export async function paseoModules(): Promise<string> {
  const candidates = [
    process.argv[1]?.match(/^(.*?node_modules)\/@getpaseo\/server\//)?.[1],
    "/Applications/Paseo.app/Contents/Resources/app.asar/node_modules",
    join(process.env.HOME ?? "", "Applications/Paseo.app/Contents/Resources/app.asar/node_modules"),
    join(dirname(dirname(process.execPath)), "lib/node_modules/@getpaseo/server/node_modules"),
    join(dirname(dirname(process.execPath)), "lib/node_modules"),
  ];
  const plugin = await pluginDirectory();
  if (plugin) candidates.push(join(plugin, "node_modules"));
  const found = candidates.find((path) => path && existsSync(join(path, "sherpa-onnx-node", "package.json")));
  if (!found) throw new Error("sherpa-onnx-node was not found in the Paseo installation");
  return found;
}

export async function ensureWorker(): Promise<string> {
  const file = join(dataDir(), `transcribe-worker-${hash(TRANSCRIBE_WORKER)}.cjs`);
  if (!existsSync(file)) {
    await mkdir(dataDir(), { recursive: true });
    await writeFile(file, TRANSCRIBE_WORKER);
  }
  return file;
}
