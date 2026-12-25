import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";

interface CaptureEvent {
  event: "ready" | "level" | "stopped" | "error" | "warning" | "permissions";
  message?: string;
  mic?: number;
  system?: number;
  seconds?: number;
  microphone?: string;
  screenRecording?: string;
}

export interface Capture {
  readonly levels: { seconds: number; mic: number; system: number };
  readonly warnings: string[];
  /** Resolves when the capture process has ended, for any reason. */
  readonly done: Promise<{ seconds: number; error: string | null }>;
  stop(): Promise<{ seconds: number; error: string | null }>;
}

export async function startCapture(binary: string, output: string): Promise<Capture> {
  const child = spawnProcess(binary, ["record", "--output", output], { stdio: "pipe" }) as ChildProcessWithoutNullStreams;
  const levels = { seconds: 0, mic: 0, system: 0 };
  const warnings: string[] = [];
  let failure: string | null = null;
  let stopped = false;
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
      levels.seconds = event.seconds ?? levels.seconds;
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
