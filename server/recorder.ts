import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";

interface CaptureEvent {
  event: "paused" | "resumed" | "ready" | "level" | "stopped" | "error" | "warning" | "permissions";
  message?: string;
  mic?: number;
  system?: number;
  seconds?: number;
  micSilent?: boolean;
  systemSilent?: boolean;
  microphone?: string;
  screenRecording?: string;
}

export interface Capture {
  readonly levels: { seconds: number; mic: number; system: number; micSilent: boolean; systemSilent: boolean };
  readonly warnings: string[];
  /** As last confirmed by the capture process, which the menu bar can also change. */
  readonly paused: boolean;
  setPaused(paused: boolean): Promise<void>;
  /** Resolves when the capture process has ended, for any reason. */
  readonly done: Promise<{ seconds: number; error: string | null }>;
  stop(): Promise<{ seconds: number; error: string | null }>;
}

export async function startCapture(binary: string, output: string, language: string): Promise<Capture> {
  const child = spawnProcess(binary, ["record", "--output", output, "--language", language], { stdio: "pipe" }) as ChildProcessWithoutNullStreams;
  const levels = { seconds: 0, mic: 0, system: 0, micSilent: false, systemSilent: false };
  const warnings: string[] = [];
  let failure: string | null = null;
  let stopped = false;
  let paused = false;
  let onPausedChange: () => void = () => {};
  let stderr = "";
  let onReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    onReady = resolve;
  });

  child.stdin.on("error", () => {});
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000);
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    let event: CaptureEvent;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event.event === "ready") onReady();
    if (event.event === "level") {
      levels.mic = event.mic ?? 0;
      levels.system = event.system ?? 0;
      levels.micSilent = event.micSilent ?? false;
      levels.systemSilent = event.systemSilent ?? false;
      levels.seconds = event.seconds ?? levels.seconds;
    }
    if (event.event === "paused" || event.event === "resumed") {
      paused = event.event === "paused";
      levels.seconds = event.seconds ?? levels.seconds;
      if (paused) levels.mic = levels.system = 0;
      onPausedChange();
    }
    if (event.event === "warning" && event.message) warnings.push(event.message);
    if (event.event === "error") failure = event.message ?? "Audio capture failed";
    if (event.event === "stopped") {
      stopped = true;
      levels.seconds = event.seconds ?? levels.seconds;
    }
  });

  const done = new Promise<{ seconds: number; error: string | null }>((resolve) => {
    child.on("error", (error) => resolve({ seconds: levels.seconds, error: error.message }));
    child.on("close", (code) => {
      const error = stopped ? null : (failure ?? (stderr.trim() || `audio-capture exited with code ${code}`));
      resolve({ seconds: levels.seconds, error });
    });
  });

  // Generous: the first run waits for the user to answer the macOS permission prompts.
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<{ seconds: number; error: string }>((resolve) => {
    timer = setTimeout(() => resolve({ seconds: 0, error: "Audio capture did not start in time" }), 90_000);
  });
  const early = await Promise.race([ready.then(() => null), done, timeout]);
  clearTimeout(timer);
  if (early) {
    await terminateProcess(child, "SIGKILL").catch(() => {});
    throw new Error(early.error ?? "Audio capture stopped before it started");
  }

  return {
    levels,
    warnings,
    done,
    get paused() {
      return paused;
    },
    async setPaused(value) {
      if (value === paused) return;
      const confirmed = new Promise<void>((resolve) => {
        onPausedChange = resolve;
      });
      child.stdin.write(value ? "pause\n" : "resume\n");
      await Promise.race([confirmed, done, new Promise((resolve) => setTimeout(resolve, 3000).unref())]);
      if (paused !== value) throw new Error("The recorder did not respond");
    },
    async stop() {
      child.stdin.write("stop\n");
      const killer = setTimeout(() => void terminateProcess(child, "SIGTERM"), 15_000);
      const result = await done;
      clearTimeout(killer);
      return result;
    },
  };
}

export async function capturePermissions(binary: string, request: boolean) {
  const child = spawnProcess(binary, [request ? "request" : "check"], { stdio: "pipe" }) as ChildProcessWithoutNullStreams;
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  const timer = setTimeout(() => void terminateProcess(child, "SIGKILL"), 90_000);
  await new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", () => resolve());
  }).finally(() => clearTimeout(timer));
  const event = JSON.parse(output.trim().split("\n").pop() || "{}") as CaptureEvent;
  return { microphone: event.microphone ?? "unknown", screenRecording: event.screenRecording ?? "unknown" };
}
