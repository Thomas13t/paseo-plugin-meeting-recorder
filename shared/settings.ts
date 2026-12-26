import { z } from "zod";

export const PASEO_DEFAULT_MODEL = "paseo-default";

export const LanguageSchema = z.enum(["auto", "it", "en", "es", "fr", "de"]);
export const SummaryProviderSchema = z.enum(["paseo", "ollama", "openai"]);

export const AgentAccessSchema = z.enum(["all", "workspace", "off"]);
export type AgentAccess = z.infer<typeof AgentAccessSchema>;

export const SettingsSchema = z.object({
  agents: z.object({ access: AgentAccessSchema.default("all") }).prefault({}),
  ui: z.object({ language: z.enum(["it", "en"]).default("en") }).prefault({}),
  stt: z
    .object({
      model: z.string().default(PASEO_DEFAULT_MODEL),
      diarization: z.boolean().default(true),
      language: LanguageSchema.default("auto"),
      keepAudio: z.boolean().default(false),
      /** Consent to download models from GitHub; nothing is downloaded without it. */
      allowModelDownload: z.boolean().default(false),
    })
    .prefault({}),
  llm: z
    .object({
      provider: SummaryProviderSchema.default("paseo"),
      /** `provider/model` for Paseo agents; empty picks an available provider. */
      paseoProvider: z.string().default(""),
      ollamaUrl: z.string().default("http://localhost:11434"),
      ollamaModel: z.string().default("llama3.2"),
      openaiUrl: z.string().default("https://api.openai.com/v1"),
      openaiModel: z.string().default("gpt-4o-mini"),
      stylePrompt: z.string().default(""),
    })
    .prefault({}),
  output: z
    .object({
      includeTranscriptInExport: z.boolean().default(false),
      transcriptPlacement: z.enum(["inline", "separate"]).default("inline"),
      folder: z.object({ enabled: z.boolean().default(false), path: z.string().default("") }).prefault({}),
      appleNotes: z.object({ enabled: z.boolean().default(false), folder: z.string().default("Riunioni") }).prefault({}),
      notion: z.object({ enabled: z.boolean().default(false), databaseId: z.string().default("") }).prefault({}),
      webhook: z.object({ enabled: z.boolean().default(false), url: z.string().default("") }).prefault({}),
    })
    .prefault({}),
});

export type Settings = z.infer<typeof SettingsSchema>;

export const SecretNameSchema = z.enum(["openaiApiKey", "notionToken"]);
export type SecretName = z.infer<typeof SecretNameSchema>;

/** A string stores the secret, `null` deletes it, an absent key leaves it unchanged. */
export const SecretsPatchSchema = z.object({
  openaiApiKey: z.string().nullable().optional(),
  notionToken: z.string().nullable().optional(),
});
