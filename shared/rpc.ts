import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { DestinationSchema, ExportResultSchema, MeetingSchema, StageSchema } from "./meeting";
import { SecretsPatchSchema, SettingsSchema } from "./settings";

const Empty = z.object({});
const Id = z.object({ id: z.string() });

export const JobSchema = z.object({
  id: z.string(),
  title: z.string(),
  stage: StageSchema,
  progress: z.number().nullable(),
  detail: z.string(),
});
export type Job = z.infer<typeof JobSchema>;

export const StatusSchema = z.object({
  recording: z
    .object({
      id: z.string(),
      seconds: z.number(),
      mic: z.number(),
      system: z.number(),
      starting: z.boolean(),
      paused: z.boolean(),
      micSilent: z.boolean(),
      systemSilent: z.boolean(),
    })
    .nullable(),
  jobs: z.array(JobSchema),
  lastError: z.string().nullable(),
  lastFinishedId: z.string().nullable(),
});
export type Status = z.infer<typeof StatusSchema>;

export const startRecordingRpc = defineRpc({
  name: "start_recording",
  input: z.object({ workspaceId: z.string().optional() }),
  output: Id,
});
export const stopRecordingRpc = defineRpc({ name: "stop_recording", input: Empty, output: Id });
export const pauseRecordingRpc = defineRpc({
  name: "pause_recording",
  input: z.object({ paused: z.boolean() }),
  output: z.object({ paused: z.boolean() }),
});
export const getStatusRpc = defineRpc({ name: "get_status", input: Empty, output: StatusSchema });

export const MeetingListItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  startedAt: z.string(),
  durationSeconds: z.number(),
  stage: StageSchema,
  participants: z.array(z.string()),
  snippet: z.string(),
});
export type MeetingListItem = z.infer<typeof MeetingListItemSchema>;

export const listMeetingsRpc = defineRpc({
  name: "list_meetings",
  input: z.object({ query: z.string().default(""), archived: z.boolean().default(false) }),
  output: z.object({ meetings: z.array(MeetingListItemSchema) }),
});

export const MeetingViewSchema = z.object({
  meeting: MeetingSchema,
  title: z.string(),
  participants: z.array(z.string()),
  summaryMarkdown: z.string(),
  transcript: z.string(),
});
export type MeetingView = z.infer<typeof MeetingViewSchema>;

export const getMeetingRpc = defineRpc({ name: "get_meeting", input: Id, output: MeetingViewSchema });
export const renameSpeakerRpc = defineRpc({
  name: "rename_speaker",
  input: z.object({ id: z.string(), speaker: z.string(), name: z.string().max(80) }),
  output: MeetingViewSchema,
});
export const regenerateSummaryRpc = defineRpc({ name: "regenerate_summary", input: Id, output: Id });
export const retranscribeRpc = defineRpc({ name: "retranscribe", input: Id, output: Id });
export const archiveMeetingRpc = defineRpc({
  name: "archive_meeting",
  input: z.object({ id: z.string(), archived: z.boolean() }),
  output: Id,
});
export const setMeetingWorkspaceRpc = defineRpc({
  name: "set_meeting_workspace",
  input: z.object({ id: z.string(), workspaceId: z.string().nullable() }),
  output: MeetingViewSchema,
});
export const listWorkspacesRpc = defineRpc({
  name: "list_workspaces",
  input: Empty,
  output: z.object({ workspaces: z.array(z.object({ id: z.string(), name: z.string(), project: z.string() })) }),
});
export const createWorkspaceRpc = defineRpc({
  name: "create_workspace",
  input: z.object({ name: z.string().trim().min(1).max(80) }),
  output: Id,
});
export const deleteMeetingRpc = defineRpc({ name: "delete_meeting", input: Id, output: Id });

export const openConversationRpc = defineRpc({
  name: "open_conversation",
  input: z.object({ id: z.string(), workspaceId: z.string().optional() }),
  output: z.object({ agentId: z.string() }),
});

export const SettingsViewSchema = z.object({
  settings: SettingsSchema,
  secrets: z.object({ openaiApiKey: z.boolean(), notionToken: z.boolean() }),
});
export type SettingsView = z.infer<typeof SettingsViewSchema>;

export const getSettingsRpc = defineRpc({ name: "get_settings", input: Empty, output: SettingsViewSchema });
export const updateSettingsRpc = defineRpc({
  name: "update_settings",
  input: z.object({ settings: SettingsSchema, secrets: SecretsPatchSchema.default({}) }),
  output: SettingsViewSchema,
});

export const listAvailableModelsRpc = defineRpc({
  name: "list_available_models",
  input: Empty,
  output: z.object({
    modelsDir: z.string(),
    models: z.array(z.object({ id: z.string(), directory: z.string(), family: z.string() })),
    paseoDefault: z.string().nullable(),
    paseoLanguage: z.string().nullable(),
  }),
});

export const exportMeetingRpc = defineRpc({
  name: "export_meeting",
  input: z.object({
    id: z.string(),
    includeTranscript: z.boolean().optional(),
    destinations: z.array(DestinationSchema).optional(),
  }),
  output: z.object({ results: z.array(ExportResultSchema) }),
});

export const testExportRpc = defineRpc({
  name: "test_export",
  input: z.object({ destination: DestinationSchema }),
  output: ExportResultSchema,
});

export const permissionsRpc = defineRpc({
  name: "permissions",
  input: z.object({ request: z.boolean().default(false) }),
  output: z.object({ microphone: z.string(), screenRecording: z.string() }),
});
