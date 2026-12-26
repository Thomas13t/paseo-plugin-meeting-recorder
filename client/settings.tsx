import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import type { Destination } from "../shared/meeting";
import { getSettingsRpc, listAvailableModelsRpc, type SettingsView, testExportRpc, updateSettingsRpc } from "../shared/rpc";
import { PASEO_DEFAULT_MODEL, type SecretName, type Settings } from "../shared/settings";
import { Button, Label, Notice, Row, useStrings } from "./kit";

const LANGUAGE_NAMES = { it: "Italiano", en: "English", es: "Español", fr: "Français", de: "Deutsch" } as const;

export function SettingsTab({ theme }: { theme: PluginTheme }) {
  const strings = useStrings();
  const get = useRpc(getSettingsRpc);
  const settings = useQuery({ queryKey: ["meeting-recorder", "settings"], queryFn: () => get({}), staleTime: Infinity });
  if (settings.error) return <Notice theme={theme} tone="danger" text={settings.error.message} />;
  if (!settings.data) return <Label theme={theme} muted>{strings.settings.loading}</Label>;
  return <Form theme={theme} initial={settings.data} />;
}

function Form({ theme, initial }: { theme: PluginTheme; initial: SettingsView }) {
  const strings = useStrings();
  const s = strings.settings;
  const languages = [
    { value: "auto" as const, label: s.automatic },
    ...(["it", "en", "es", "fr", "de"] as const).map((value) => ({ value, label: LANGUAGE_NAMES[value] })),
  ];
  const [draft, setDraft] = useState<Settings>(initial.settings);
  const [secrets, setSecrets] = useState<Partial<Record<SecretName, string | null>>>({});
  // Inputs keep their own text: bumping the key reloads them after a save.
  const [generation, setGeneration] = useState(0);
  const queryClient = useQueryClient();
  const update = useRpc(updateSettingsRpc);
  const test = useRpc(testExportRpc);
  const listModels = useRpc(listAvailableModelsRpc);
  const models = useQuery({ queryKey: ["meeting-recorder", "models"], queryFn: () => listModels({}) });

  const save = async () => {
    const view = await update({ settings: draft, secrets });
    queryClient.setQueryData(["meeting-recorder", "settings"], view);
    setSecrets({});
    setGeneration((g) => g + 1);
    return view;
  };
  const saveMutation = useMutation({ mutationFn: save });
  const testMutation = useMutation({
    mutationFn: async (destination: Destination) => {
      await save();
      return test({ destination });
    },
  });

  const { stt, llm, output } = draft;
  const setStt = (change: Partial<Settings["stt"]>) => setDraft((d) => ({ ...d, stt: { ...d.stt, ...change } }));
  const setLlm = (change: Partial<Settings["llm"]>) => setDraft((d) => ({ ...d, llm: { ...d.llm, ...change } }));
  const setOutput = (change: Partial<Settings["output"]>) => setDraft((d) => ({ ...d, output: { ...d.output, ...change } }));
  const saved = queryClient.getQueryData<SettingsView>(["meeting-recorder", "settings"]) ?? initial;

  const modelOptions = [
    {
      value: PASEO_DEFAULT_MODEL,
      label: `${s.paseoDefault}${models.data?.paseoDefault ? ` (${models.data.paseoDefault})` : ""}`,
    },
    ...(models.data?.models ?? []).map((m) => ({ value: m.id, label: m.id })),
  ];
  if (!modelOptions.some((o) => o.value === stt.model)) modelOptions.push({ value: stt.model, label: `${stt.model} (${s.notFound})` });

  const secret = (name: SecretName, label: string) => (
    <>
      <SettingsInput
        key={`${name}-${generation}`}
        label={label}
        hint={saved.secrets[name] ? s.savedSecret : s.secret}
        placeholder={saved.secrets[name] ? "••••••••" : ""}
        secureTextEntry
        onChangeText={(text) => setSecrets((current) => ({ ...current, [name]: text || undefined }))}
      />
      {saved.secrets[name] ? (
        <SettingsAction
          label={s.removeLabel(label)}
          actionLabel={secrets[name] === null ? s.willRemove : s.remove}
          onPress={() => setSecrets((current) => ({ ...current, [name]: null }))}
        />
      ) : null}
    </>
  );

  const text = (label: string, value: string, onChangeText: (value: string) => void, placeholder = "", hint?: string) => (
    <SettingsInput
      key={`${label}-${generation}`}
      label={label}
      hint={hint}
      initialValue={value}
      placeholder={placeholder}
      onChangeText={onChangeText}
    />
  );

  const testButton = (destination: Destination) => (
    <SettingsAction
      label={s.testLabel}
      actionLabel={s.test}
      hint={testMutation.variables === destination && testMutation.data ? testMutation.data.detail : s.testHint}
      error={testMutation.variables === destination && testMutation.data?.ok === false ? testMutation.data.detail : null}
      disabled={testMutation.isPending}
      onPress={() => testMutation.mutate(destination)}
    />
  );

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title={s.language}>
        <SettingsCard>
          <SettingsSelect
            label={s.interfaceLanguage}
            value={draft.ui.language}
            options={[
              { value: "it", label: "Italiano" },
              { value: "en", label: "English" },
            ]}
            onValueChange={(language) => setDraft((d) => ({ ...d, ui: { language } }))}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={s.agentAccess}>
        <SettingsCard>
          <SettingsSelect
            label={s.agentAccessLabel}
            hint={s.agentAccessHint}
            value={draft.agents.access}
            options={[
              { value: "all", label: s.accessAll },
              { value: "workspace", label: s.accessWorkspace },
              { value: "off", label: s.accessOff },
            ]}
            onValueChange={(access) => setDraft((d) => ({ ...d, agents: { access } }))}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={s.stt}>
        <SettingsCard>
          <SettingsSelect
            label={s.model}
            hint={models.data ? s.modelsIn(models.data.modelsDir) : undefined}
            error={models.error?.message ?? (models.data && !models.data.models.length ? s.noModels : null)}
            value={stt.model}
            options={modelOptions}
            onValueChange={(model) => setStt({ model })}
          />
          <SettingsSwitch
            label={s.diarization}
            hint={s.diarizationHint}
            value={stt.diarization}
            onValueChange={(diarization) => setStt({ diarization })}
          />
          <SettingsSwitch
            label={s.download}
            hint={s.downloadHint}
            value={stt.allowModelDownload}
            onValueChange={(allowModelDownload) => setStt({ allowModelDownload })}
          />
          <SettingsSelect
            label={s.spokenLanguage}
            hint={s.spokenLanguageHint}
            value={stt.language}
            options={languages}
            onValueChange={(language) => setStt({ language })}
          />
          <SettingsSwitch
            label={s.keepAudio}
            hint={s.keepAudioHint}
            value={stt.keepAudio}
            onValueChange={(keepAudio) => setStt({ keepAudio })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={s.llm}>
        <SettingsCard>
          <SettingsSelect
            label="Provider"
            value={llm.provider}
            options={[
              { value: "paseo", label: "Paseo Default Agent" },
              { value: "ollama", label: s.ollama },
              { value: "openai", label: s.openai },
            ]}
            onValueChange={(provider) => setLlm({ provider })}
          />
          {llm.provider === "paseo" &&
            text(s.providerModel, llm.paseoProvider, (paseoProvider) => setLlm({ paseoProvider }), "claude/<modello>", s.providerModelHint)}
          {llm.provider === "ollama" && text(s.ollamaUrl, llm.ollamaUrl, (ollamaUrl) => setLlm({ ollamaUrl }))}
          {llm.provider === "ollama" && text(s.ollamaModel, llm.ollamaModel, (ollamaModel) => setLlm({ ollamaModel }), "llama3.2")}
          {llm.provider === "openai" && text(s.apiUrl, llm.openaiUrl, (openaiUrl) => setLlm({ openaiUrl }))}
          {llm.provider === "openai" && text(s.apiModel, llm.openaiModel, (openaiModel) => setLlm({ openaiModel }), "gpt-4o-mini")}
          {llm.provider === "openai" && secret("openaiApiKey", "API Key")}
          {text(s.style, llm.stylePrompt, (stylePrompt) => setLlm({ stylePrompt }), s.stylePlaceholder)}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={s.output}>
        <SettingsCard>
          <SettingsSwitch
            label={s.includeTranscript}
            value={output.includeTranscriptInExport}
            onValueChange={(includeTranscriptInExport) => setOutput({ includeTranscriptInExport })}
          />
          <SettingsSelect
            label={s.placement}
            value={output.transcriptPlacement}
            options={[
              { value: "inline", label: s.inline },
              { value: "separate", label: s.separate },
            ]}
            onValueChange={(transcriptPlacement) => setOutput({ transcriptPlacement })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={s.folder}>
        <SettingsCard>
          <SettingsSwitch label={s.saveMd} value={output.folder.enabled} onValueChange={(enabled) => setOutput({ folder: { ...output.folder, enabled } })} />
          {text(s.path, output.folder.path, (path) => setOutput({ folder: { ...output.folder, path } }), "~/Documents/Vault/Meetings")}
          {testButton("folder")}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={s.notes}>
        <SettingsCard>
          <SettingsSwitch label={s.createNote} value={output.appleNotes.enabled} onValueChange={(enabled) => setOutput({ appleNotes: { ...output.appleNotes, enabled } })} />
          {text(s.notesFolder, output.appleNotes.folder, (folder) => setOutput({ appleNotes: { ...output.appleNotes, folder } }), "Riunioni")}
          {testButton("appleNotes")}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Notion">
        <SettingsCard>
          <SettingsSwitch label={s.createPage} value={output.notion.enabled} onValueChange={(enabled) => setOutput({ notion: { ...output.notion, enabled } })} />
          {secret("notionToken", "Integration Token")}
          {text("Database ID", output.notion.databaseId, (databaseId) => setOutput({ notion: { ...output.notion, databaseId } }))}
          {testButton("notion")}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Webhook">
        <SettingsCard>
          <SettingsSwitch label={s.sendPost} value={output.webhook.enabled} onValueChange={(enabled) => setOutput({ webhook: { ...output.webhook, enabled } })} />
          {text("URL", output.webhook.url, (url) => setOutput({ webhook: { ...output.webhook, url } }), "https://…")}
          {testButton("webhook")}
        </SettingsCard>
      </SettingsSection>

      {saveMutation.error || testMutation.error ? (
        <Notice theme={theme} tone="danger" text={(saveMutation.error ?? testMutation.error)!.message} />
      ) : null}
      {saveMutation.isSuccess ? <Notice theme={theme} tone="success" text={s.saved} /> : null}
      <Row>
        <Button theme={theme} tone="primary" label={s.save} disabled={saveMutation.isPending} onPress={() => saveMutation.mutate()} />
      </Row>
    </View>
  );
}
