import { z } from "zod";

export const SegmentSchema = z.object({
  start: z.number(),
  end: z.number(),
  /** Canonical speaker id: "Tu", "Partecipante 1", ... Display names are applied on top. */
  speaker: z.string(),
  channel: z.enum(["mic", "system"]),
  text: z.string(),
});
export type Segment = z.infer<typeof SegmentSchema>;

export const SummarySchema = z.object({
  title: z.string(),
  executiveSummary: z.string(),
  keyPoints: z.array(z.string()),
  decisions: z.array(z.string()),
  actionItems: z.array(z.object({ owner: z.string(), task: z.string() })),
});
export type Summary = z.infer<typeof SummarySchema>;

export const DestinationSchema = z.enum(["folder", "appleNotes", "notion", "webhook"]);
export type Destination = z.infer<typeof DestinationSchema>;

export const ExportResultSchema = z.object({
  destination: DestinationSchema,
  ok: z.boolean(),
  detail: z.string(),
  at: z.string(),
});
export type ExportResult = z.infer<typeof ExportResultSchema>;

export const StageSchema = z.enum(["recording", "transcribing", "summarizing", "exporting", "done", "error"]);
export type Stage = z.infer<typeof StageSchema>;

export const MeetingSchema = z.object({
  id: z.string(),
  startedAt: z.string(),
  durationSeconds: z.number(),
  stage: StageSchema,
  error: z.string().nullable(),
  warnings: z.array(z.string()),
  segments: z.array(SegmentSchema),
  speakerNames: z.record(z.string(), z.string()),
  summary: SummarySchema.nullable(),
  sttModel: z.string().nullable(),
  audioFile: z.string().nullable(),
  markdownFile: z.string().nullable(),
  exports: z.array(ExportResultSchema),
  /** Hidden from the main list; still searchable by agents. */
  archived: z.boolean().default(false),
  /** The workspace the meeting belongs to, if any. */
  workspaceId: z.string().nullable().default(null),
});
export type Meeting = z.infer<typeof MeetingSchema>;
