import type { Segment } from "../shared/meeting";

const normalize = (word: string) =>
  word.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, "");

const words = (text: string) => text.split(/\s+/).map(normalize).filter(Boolean);

/** Shortest run of identical consecutive words that counts as the same utterance heard twice. */
const MIN_RUN = 3;
/** The two channels are cut by separate detectors, so their timestamps drift a little. */
const SLACK_SECONDS = 1;

/** Marks the words of `own` that belong to a run also present in `heard`. */
function echoedWords(own: string[], heard: string[]): boolean[] {
  const echoed = own.map(() => false);
  let previous: number[] = [];
  for (let i = 0; i < own.length; i++) {
    const current: number[] = [];
    for (let j = 0; j < heard.length; j++) {
      if (own[i] !== heard[j]) continue;
      const run = (previous[j - 1] ?? 0) + 1;
      current[j] = run;
      if (run >= MIN_RUN) echoed.fill(true, i - run + 1, i + 1);
    }
    previous = current;
  }
  return echoed;
}

/**
 * Without headphones the microphone also hears the remote participants. Removes from each
 * microphone segment what was said on the system channel at the same time, keeping the user's own
 * words when the segment holds both. A mostly echoed segment is dropped, garbled leftovers included.
 */
export function removeEcho(segments: Segment[]): Segment[] {
  const system = segments.filter((segment) => segment.channel === "system");
  return segments.flatMap((segment) => {
    if (segment.channel !== "mic") return [segment];
    const heard = system
      .filter((o) => Math.min(o.end, segment.end) - Math.max(o.start, segment.start) > -SLACK_SECONDS)
      .flatMap((other) => words(other.text));
    const tokens = segment.text.split(/\s+/).filter((token) => normalize(token));
    const echoed = echoedWords(tokens.map(normalize), heard);
    if (!echoed.includes(true)) return [segment];
    const kept = tokens.filter((_, index) => !echoed[index]);
    // What is left of a plain echo is a few misheard words; real speech is longer than that.
    const mostlyEcho = kept.length < tokens.length / 2 && kept.length < 5;
    if (mostlyEcho || kept.length < MIN_RUN) return [];
    return [{ ...segment, text: kept.join(" ") }];
  });
}
