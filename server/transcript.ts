import type { Segment } from "../shared/meeting";

const words = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Without headphones the microphone also hears the remote participants. Drops microphone
 * segments whose words were almost all said on the system channel at the same time.
 */
export function removeEcho(segments: Segment[]): Segment[] {
  const system = segments.filter((segment) => segment.channel === "system");
  return segments.filter((segment) => {
    if (segment.channel !== "mic") return true;
    const own = words(segment.text);
    if (own.length < 4) return true;
    const heard = new Set(
      system
        .filter((other) => Math.min(other.end, segment.end) - Math.max(other.start, segment.start) > 0.5)
        .flatMap((other) => words(other.text)),
    );
    return own.filter((word) => heard.has(word)).length / own.length < 0.8;
  });
}
