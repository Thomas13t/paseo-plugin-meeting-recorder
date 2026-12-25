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
import { Button, Label, Notice, Row } from "./kit";

const LANGUAGES = [
  ["auto", "Automatica"],
  ["it", "Italiano"],
  ["en", "English"],
  ["es", "Español"],
  ["fr", "Français"],
  ["de", "Deutsch"],
].map(([value, label]) => ({ value: value as Settings["stt"]["language"], label: label! }));

export function SettingsTab({ theme }: { theme: PluginTheme }) {
  const get = useRpc(getSettingsRpc);
  const settings = useQuery({ queryKey: ["meeting-recorder", "settings"], queryFn: () => get({}), staleTime: Infinity });
  if (settings.error) return <Notice theme={theme} tone="danger" text={settings.error.message} />;
  if (!settings.data) return <Label theme={theme} muted>Caricamento…</Label>;
  return <Form theme={theme} initial={settings.data} />;
}

function Form({ theme, initial }: { theme: PluginTheme; initial: SettingsView }) {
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
      label: `Usa default di Paseo${models.data?.paseoDefault ? ` (${models.data.paseoDefault})` : ""}`,
    },
    ...(models.data?.models ?? []).map((m) => ({ value: m.id, label: m.id })),
  ];
  if (!modelOptions.some((o) => o.value === stt.model)) modelOptions.push({ value: stt.model, label: `${stt.model} (non trovato)` });

  const secret = (name: SecretName, label: string) => (
    <>
      <SettingsInput
        key={`${name}-${generation}`}
        label={label}
        hint={saved.secrets[name] ? "Salvata nel Portachiavi. Scrivi per sostituirla." : "Salvata nel Portachiavi di macOS."}
        placeholder={saved.secrets[name] ? "••••••••" : ""}
        secureTextEntry
        onChangeText={(text) => setSecrets((s) => ({ ...s, [name]: text || undefined }))}
      />
      {saved.secrets[name] ? (
        <SettingsAction
          label={`Rimuovi ${label}`}
          actionLabel={secrets[name] === null ? "Verrà rimossa al salvataggio" : "Rimuovi"}
          onPress={() => setSecrets((s) => ({ ...s, [name]: null }))}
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
      label="Verifica la destinazione"
      actionLabel="Testa esportazione"
      hint={testMutation.variables === destination && testMutation.data ? testMutation.data.detail : "Salva le impostazioni e prova."}
      error={testMutation.variables === destination && testMutation.data?.ok === false ? testMutation.data.detail : null}
      disabled={testMutation.isPending}
      onPress={() => testMutation.mutate(destination)}
    />
  );

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title="Motore trascrizione (STT)">
        <SettingsCard>
          <SettingsSelect
            label="Modello"
            hint={models.data ? `Modelli in ${models.data.modelsDir}` : undefined}
            error={models.error?.message ?? (models.data && !models.data.models.length ? "Nessun modello scaricato in Paseo" : null)}
            value={stt.model}
            options={modelOptions}
            onValueChange={(model) => setStt({ model })}
          />
          <SettingsSwitch
            label="Riconoscimento parlanti (Diarization)"
            hint="Richiede due modelli che Paseo non include."
            value={stt.diarization}
            onValueChange={(diarization) => setStt({ diarization })}
          />
          <SettingsSwitch
            label="Autorizza il download dei modelli"
            hint="Circa 45 MB, una sola volta, da github.com/k2-fsa/sherpa-onnx. Senza, i partecipanti remoti non vengono distinti."
            value={stt.allowModelDownload}
            onValueChange={(allowModelDownload) => setStt({ allowModelDownload })}
          />
          <SettingsSelect
            label="Lingua"
            hint="I modelli Parakeet rilevano la lingua da soli; la scelta vale per Whisper."
            value={stt.language}
            options={LANGUAGES}
            onValueChange={(language) => setStt({ language })}
          />
          <SettingsSwitch
            label="Conserva l'audio"
            hint="Se disattivo, il WAV viene eliminato dopo la trascrizione."
            value={stt.keepAudio}
            onValueChange={(keepAudio) => setStt({ keepAudio })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Motore riassunto (LLM)">
        <SettingsCard>
          <SettingsSelect
            label="Provider"
            value={llm.provider}
            options={[
              { value: "paseo", label: "Paseo Default Agent" },
              { value: "ollama", label: "Ollama (Locale)" },
              { value: "openai", label: "OpenAI / API Compatibile" },
            ]}
            onValueChange={(provider) => setLlm({ provider })}
          />
          {llm.provider === "paseo" &&
            text("Provider/modello", llm.paseoProvider, (paseoProvider) => setLlm({ paseoProvider }), "claude/<modello>", "Vuoto: scelta automatica.")}
          {llm.provider === "ollama" && text("Endpoint Ollama", llm.ollamaUrl, (ollamaUrl) => setLlm({ ollamaUrl }))}
          {llm.provider === "ollama" && text("Modello Ollama", llm.ollamaModel, (ollamaModel) => setLlm({ ollamaModel }), "llama3.2")}
          {llm.provider === "openai" && text("Endpoint API", llm.openaiUrl, (openaiUrl) => setLlm({ openaiUrl }))}
          {llm.provider === "openai" && text("Modello API", llm.openaiModel, (openaiModel) => setLlm({ openaiModel }), "gpt-4o-mini")}
          {llm.provider === "openai" && secret("openaiApiKey", "API Key")}
          {text("Stile del riassunto", llm.stylePrompt, (stylePrompt) => setLlm({ stylePrompt }), "Es. molto conciso, tono formale")}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Output ed esportazione automatica">
        <SettingsCard>
          <SettingsSwitch
            label="Includi trascrizione completa nell'output/esportazione"
            value={output.includeTranscriptInExport}
            onValueChange={(includeTranscriptInExport) => setOutput({ includeTranscriptInExport })}
          />
          <SettingsSelect
            label="Posizione della trascrizione"
            value={output.transcriptPlacement}
            options={[
              { value: "inline", label: "In fondo al documento" },
              { value: "separate", label: "Documento separato" },
            ]}
            onValueChange={(transcriptPlacement) => setOutput({ transcriptPlacement })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Cartella locale / Obsidian">
        <SettingsCard>
          <SettingsSwitch label="Salva automaticamente il .md" value={output.folder.enabled} onValueChange={(enabled) => setOutput({ folder: { ...output.folder, enabled } })} />
          {text("Percorso", output.folder.path, (path) => setOutput({ folder: { ...output.folder, path } }), "~/Documents/Vault/Meetings")}
          {testButton("folder")}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Apple Note">
        <SettingsCard>
          <SettingsSwitch label="Crea automaticamente una nota" value={output.appleNotes.enabled} onValueChange={(enabled) => setOutput({ appleNotes: { ...output.appleNotes, enabled } })} />
          {text("Cartella in Note", output.appleNotes.folder, (folder) => setOutput({ appleNotes: { ...output.appleNotes, folder } }), "Riunioni")}
          {testButton("appleNotes")}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Notion">
        <SettingsCard>
          <SettingsSwitch label="Crea automaticamente una pagina" value={output.notion.enabled} onValueChange={(enabled) => setOutput({ notion: { ...output.notion, enabled } })} />
          {secret("notionToken", "Integration Token")}
          {text("Database ID", output.notion.databaseId, (databaseId) => setOutput({ notion: { ...output.notion, databaseId } }))}
          {testButton("notion")}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Webhook">
        <SettingsCard>
          <SettingsSwitch label="Invia un POST JSON" value={output.webhook.enabled} onValueChange={(enabled) => setOutput({ webhook: { ...output.webhook, enabled } })} />
          {text("URL", output.webhook.url, (url) => setOutput({ webhook: { ...output.webhook, url } }), "https://…")}
          {testButton("webhook")}
        </SettingsCard>
      </SettingsSection>

      {saveMutation.error || testMutation.error ? (
        <Notice theme={theme} tone="danger" text={(saveMutation.error ?? testMutation.error)!.message} />
      ) : null}
      {saveMutation.isSuccess ? <Notice theme={theme} tone="success" text="Impostazioni salvate" /> : null}
      <Row>
        <Button theme={theme} tone="primary" label="Salva impostazioni" disabled={saveMutation.isPending} onPress={() => saveMutation.mutate()} />
      </Row>
    </View>
  );
}
