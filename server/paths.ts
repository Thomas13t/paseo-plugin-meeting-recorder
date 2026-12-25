import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const PLUGIN_ID = "meeting-recorder";

export function paseoHome(): string {
  const value = process.env.PASEO_HOME?.trim();
  if (!value) return join(homedir(), ".paseo");
  return resolve(value.replace(/^~(?=$|\/)/, homedir()));
}

export function expandPath(path: string): string {
  return resolve(path.trim().replace(/^~(?=$|\/)/, homedir()));
}

export const dataDir = () => join(paseoHome(), "plugin-data", PLUGIN_ID);
export const meetingsDir = () => join(paseoHome(), "meetings");
export const audioDir = () => join(meetingsDir(), "audio");
export const localSpeechDir = () => join(paseoHome(), "models", "local-speech");
