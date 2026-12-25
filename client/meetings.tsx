import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { copyText, Markdown, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import {
  deleteMeetingRpc,
  exportMeetingRpc,
  getMeetingRpc,
  getSettingsRpc,
  listMeetingsRpc,
  openConversationRpc,
  type MeetingView,
  regenerateSummaryRpc,
  renameSpeakerRpc,
  retranscribeRpc,
  type Status,
} from "../shared/rpc";
import { Button, clock, fontSize, Label, Notice, Row } from "./kit";

const inputStyle = (theme: PluginTheme) => ({
  color: theme.colors.foreground,
  fontSize: fontSize(theme, "base"),
  borderWidth: 1,
  borderColor: theme.colors.border,
  borderRadius: 8,
  paddingHorizontal: 10,
  paddingVertical: 8,
});

const STAGE_LABEL: Record<string, string> = {
  recording: "in registrazione",
  transcribing: "trascrizione in corso",
  summarizing: "riassunto in corso",
  exporting: "esportazione in corso",
  error: "da riprovare",
};

interface Props {
  theme: PluginTheme;
  status: Status | undefined;
  openId: string | null;
  setOpenId(id: string | null): void;
  navigation?: PluginScreenProps["navigation"];
  workspaceId?: string;
}

export function MeetingsTab({ theme, status, openId, setOpenId, navigation, workspaceId }: Props) {
  const [query, setQuery] = useState("");
  const list = useRpc(listMeetingsRpc);
  const meetings = useQuery({
    queryKey: ["meeting-recorder", "list", query],
    queryFn: () => list({ query }),
    refetchInterval: 4000,
    enabled: !openId,
  });
  if (openId) {
    return (
      <Detail
        theme={theme}
        id={openId}
        status={status}
        back={() => setOpenId(null)}
        navigation={navigation}
        workspaceId={workspaceId}
      />
    );
  }
  return (
    <View style={{ gap: 10 }}>
      <TextInput
        accessibilityLabel="Cerca nelle riunioni"
        placeholder="Cerca per titolo, persona, argomento…"
        placeholderTextColor={theme.colors.foregroundMuted}
        defaultValue={query}
        onChangeText={setQuery}
        style={inputStyle(theme)}
      />
      {meetings.error ? <Notice theme={theme} tone="danger" text={meetings.error.message} /> : null}
      {meetings.data && !meetings.data.meetings.length ? (
        <Label theme={theme} muted>
          {query ? "Nessuna riunione trovata." : "Non hai ancora registrato riunioni."}
        </Label>
      ) : null}
      {meetings.data?.meetings.map((meeting) => (
        <Pressable
          key={meeting.id}
          accessibilityRole="button"
          accessibilityLabel={`Apri ${meeting.title}`}
          onPress={() => setOpenId(meeting.id)}
          style={{ gap: 4, padding: 12, borderRadius: 8, backgroundColor: theme.colors.surface1 }}
        >
          <Label theme={theme} bold>
            {meeting.title}
          </Label>
          <Label theme={theme} muted size="sm">
            {[new Date(meeting.startedAt).toLocaleString(), clock(meeting.durationSeconds), meeting.participants.join(", "), STAGE_LABEL[meeting.stage]]
              .filter(Boolean)
              .join(" · ")}
          </Label>
          {meeting.snippet ? (
            <Label theme={theme} muted size="sm">
              {meeting.snippet}
            </Label>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

type DetailProps = Pick<Props, "theme" | "status" | "navigation" | "workspaceId"> & { id: string; back(): void };

function Detail({ theme, id, status, back, navigation, workspaceId }: DetailProps) {
  const get = useRpc(getMeetingRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = ["meeting-recorder", "meeting", id];
  const meeting = useQuery({ queryKey: key, queryFn: () => get({ id }) });
  const job = status?.jobs.find((j) => j.id === id);
  const jobStage = job?.stage;
  const { refetch } = meeting;
  useEffect(() => {
    void refetch();
  }, [jobStage, refetch]);

  const [showTranscript, setShowTranscript] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [include, setInclude] = useState<boolean | null>(null);
  const getSettings = useRpc(getSettingsRpc);
  const settings = useQuery({ queryKey: ["meeting-recorder", "settings"], queryFn: () => getSettings({}) });
  const includeTranscript = include ?? settings.data?.settings.output.includeTranscriptInExport ?? false;

  const openConversation = useRpc(openConversationRpc);
  const conversationMutation = useMutation({
    mutationFn: () => openConversation({ id, workspaceId }),
    onSuccess: ({ agentId }) => {
      if (navigation) navigation.openAgent({ agentId });
      else toast.show("Conversazione creata: la trovi nella barra laterale");
    },
  });
  const regenerate = useRpc(regenerateSummaryRpc);
  const retranscribe = useRpc(retranscribeRpc);
  const remove = useRpc(deleteMeetingRpc);
  const exportNow = useRpc(exportMeetingRpc);
  const regenerateMutation = useMutation({ mutationFn: () => regenerate({ id }) });
  const retranscribeMutation = useMutation({ mutationFn: () => retranscribe({ id }) });
  const exportMutation = useMutation({ mutationFn: () => exportNow({ id, includeTranscript }), onSuccess: () => refetch() });
  const deleteMutation = useMutation({
    mutationFn: () => remove({ id }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["meeting-recorder", "list"] });
      back();
    },
  });

  const data = meeting.data;
  const error =
    meeting.error ?? conversationMutation.error ?? regenerateMutation.error ?? retranscribeMutation.error ?? exportMutation.error ?? deleteMutation.error;

  return (
    <View style={{ gap: 14 }}>
      <Row>
        <Button theme={theme} label="← Riunioni" onPress={back} />
        {data ? (
          <Button
            theme={theme}
            tone="primary"
            label={conversationMutation.isPending ? "Apro la conversazione…" : "💬 Lavora con un agente"}
            disabled={conversationMutation.isPending || !!job}
            onPress={() => conversationMutation.mutate()}
          />
        ) : null}
        {data ? (
          <Button
            theme={theme}
            label="Copia"
            onPress={() => {
              void copyText(showTranscript ? data.transcript : data.summaryMarkdown)
                .then(() => toast.show("Copiato negli appunti"))
                .catch((e: Error) => toast.error(e.message));
            }}
          />
        ) : null}
      </Row>
      {error ? <Notice theme={theme} tone="danger" text={error.message} /> : null}
      {job ? <Notice theme={theme} tone="warning" text={`${job.detail}…`} /> : null}
      {data?.meeting.error ? <Notice theme={theme} tone="danger" text={data.meeting.error} /> : null}
      {data?.meeting.warnings.map((warning) => <Notice key={warning} theme={theme} tone="warning" text={warning} />)}

      {data ? (
        <>
          <Row>
            <Button theme={theme} label="Riassunto" selected={!showTranscript} onPress={() => setShowTranscript(false)} />
            <Button theme={theme} label="Mostra Trascrizione" selected={showTranscript} onPress={() => setShowTranscript(true)} />
          </Row>
          {showTranscript ? (
            <Text selectable style={{ color: theme.colors.foreground, fontSize: fontSize(theme, "base"), lineHeight: fontSize(theme, "base") * 1.6 }}>
              {data.transcript || "Nessuna trascrizione."}
            </Text>
          ) : (
            <Markdown>{data.summaryMarkdown}</Markdown>
          )}

          <Speakers theme={theme} view={data} onRenamed={(next) => queryClient.setQueryData(key, next)} />

          <View style={{ gap: 8 }}>
            <Row>
              <Button
                theme={theme}
                label="Rigenera riassunto"
                disabled={!!job || !data.meeting.segments.length || regenerateMutation.isPending}
                onPress={() => regenerateMutation.mutate()}
              />
              <Button theme={theme} tone="primary" label="Esporta ora" disabled={!!job || exportMutation.isPending} onPress={() => exportMutation.mutate()} />
              <Switch accessibilityLabel="Includi trascrizione" value={includeTranscript} onValueChange={setInclude} />
              <Label theme={theme} muted>
                Includi trascrizione
              </Label>
            </Row>
            {(exportMutation.data?.results ?? data.meeting.exports).map((result) => (
              <Notice key={result.destination} theme={theme} tone={result.ok ? "success" : "danger"} text={`${result.destination}: ${result.detail}`} />
            ))}
            <Row>
              {data.meeting.audioFile ? (
                <Button theme={theme} label="Ritrascrivi audio" disabled={!!job} onPress={() => retranscribeMutation.mutate()} />
              ) : null}
              <Button
                theme={theme}
                tone={confirmDelete ? "danger" : "secondary"}
                label={confirmDelete ? "Conferma eliminazione" : "Elimina"}
                disabled={!!job || deleteMutation.isPending}
                onPress={() => (confirmDelete ? deleteMutation.mutate() : setConfirmDelete(true))}
              />
              {confirmDelete ? <Button theme={theme} label="Annulla" onPress={() => setConfirmDelete(false)} /> : null}
            </Row>
          </View>
        </>
      ) : null}
    </View>
  );
}

function Speakers({ theme, view, onRenamed }: { theme: PluginTheme; view: MeetingView; onRenamed(next: MeetingView): void }) {
  const rename = useRpc(renameSpeakerRpc);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const mutation = useMutation({ mutationFn: rename, onSuccess: onRenamed });
  const speakers = [...new Set(view.meeting.segments.map((s) => s.speaker))];
  if (!speakers.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Label theme={theme} bold>
        Rinomina parlanti
      </Label>
      {speakers.map((speaker) => (
        <Row key={speaker}>
          <View style={{ minWidth: 120 }}>
            <Label theme={theme} muted>
              {speaker}
            </Label>
          </View>
          <TextInput
            accessibilityLabel={`Nome per ${speaker}`}
            defaultValue={view.meeting.speakerNames[speaker] ?? ""}
            placeholder="Nome reale"
            placeholderTextColor={theme.colors.foregroundMuted}
            onChangeText={(text) => setDrafts((d) => ({ ...d, [speaker]: text }))}
            style={[inputStyle(theme), { flexGrow: 1, minWidth: 140 }]}
          />
          <Button
            theme={theme}
            label="Salva"
            disabled={drafts[speaker] === undefined || mutation.isPending}
            onPress={() => mutation.mutate({ id: view.meeting.id, speaker, name: drafts[speaker] ?? "" })}
          />
        </Row>
      ))}
      {mutation.error ? <Notice theme={theme} tone="danger" text={mutation.error.message} /> : null}
    </View>
  );
}
