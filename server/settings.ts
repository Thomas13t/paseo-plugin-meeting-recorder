import { execFile } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type SecretName, type Settings, SettingsSchema } from "../shared/settings";
import { setLanguage } from "./language";
import { dataDir } from "./paths";

const KEYCHAIN_SERVICE = "paseo-plugin-meeting-recorder";
const settingsFile = () => join(dataDir(), "settings.json");

export async function readSettings(): Promise<Settings> {
  const settings = await loadSettings();
  setLanguage(settings.ui.language);
  return settings;
}

async function loadSettings(): Promise<Settings> {
  let raw: string;
  try {
    raw = await readFile(settingsFile(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return SettingsSchema.parse({});
    throw error;
  }
  return SettingsSchema.parse(JSON.parse(raw));
}

export async function writeSettings(settings: Settings): Promise<Settings> {
  const parsed = SettingsSchema.parse(settings);
  await mkdir(dataDir(), { recursive: true, mode: 0o700 });
  const temporary = `${settingsFile()}.tmp`;
  await writeFile(temporary, JSON.stringify(parsed, null, 2), { mode: 0o600 });
  await rename(temporary, settingsFile());
  setLanguage(parsed.ui.language);
  return parsed;
}

/** `security -i` reads commands from stdin, so secrets never appear in the process list. */
function security(command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("/usr/bin/security", ["-i"], (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || "Keychain command failed"));
      else if (/^security: /m.test(stderr)) reject(new Error(stderr.trim()));
      else resolve(stdout);
    });
    child.stdin?.end(`${command}\n`);
  });
}

const quote = (value: string) => `"${value.replace(/[\\"]/g, "\\$&")}"`;

export async function readSecret(name: SecretName): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", name, "-w"],
      (error, stdout) => resolve(error ? null : stdout.replace(/\n$/, "")),
    );
  });
}

export async function writeSecret(name: SecretName, value: string | null): Promise<void> {
  if (value === null || value === "") {
    if ((await readSecret(name)) === null) return;
    await security(`delete-generic-password -s ${quote(KEYCHAIN_SERVICE)} -a ${quote(name)}`);
    return;
  }
  const trimmed = value.trim();
  if (/[\r\n]/.test(trimmed) || !/^[\x20-\x7e]+$/.test(trimmed)) {
    throw new Error("The secret contains unsupported characters");
  }
  await security(`add-generic-password -U -s ${quote(KEYCHAIN_SERVICE)} -a ${quote(name)} -w ${quote(trimmed)}`);
  if ((await readSecret(name)) !== trimmed) throw new Error("The secret could not be saved to the Keychain");
}
