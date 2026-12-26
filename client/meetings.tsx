import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { copyText, Markdown, SettingsSelect, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import {
  archiveMeetingRpc,
  deleteMeetingRpc,
  exportMeetingRpc,
  getMeetingRpc,
  getSettingsRpc,
  listMeetingsRpc,
  listWorkspacesRpc,
  setMeetingWorkspaceRpc,
  openConversationRpc,
  type MeetingView,
  regenerateSummaryRpc,
  renameSpeakerRpc,
  retranscribeRpc,
  type Status,
} from "../shared/rpc";
import { Button, clock, fontSize, Label, Notice, Row, useStrings } from "./kit";

const inputStyle = (theme: PluginTheme) => ({
  color: theme.colors.foreground,
  fontSize: fontSize(theme, "base"),
  borderWidth: 1,
  borderColor: theme.colors.border,
  borderRadius: 8,
  paddingHorizontal: 10,
  paddingVertical: 8,
});

interface Props {
  theme: PluginTheme;
  status: Status | undefined;
  openId: string | null;
  setOpenId(id: string | null): void;
  navigation?: PluginScreenProps["navigation"];
  workspaceId?: string;
}

export function MeetingsTab({ theme, status, openId, setOpenId, navigation, workspaceId }: Props) {
  const strings = useStrings();
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const list = useRpc(listMeetingsRpc);
  const meetings = useQuery({
    queryKey: ["meeting-recorder", "list", query, archived],
    queryFn: () => list({ query, archived }),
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
      <Row>
        <Button theme={theme} label={strings.list.current} selected={!archived} onPress={() => setArchived(false)} />
        <Button theme={theme} label={strings.list.archived} selected={archived} onPress={() => setArchived(true)} />
      </Row>
      <TextInput
        accessibilityLabel={strings.list.search}
        placeholder={strings.list.searchHint}
        placeholderTextColor={theme.colors.foregroundMuted}
        defaultValue={query}
        onChangeText={setQuery}
        style={inputStyle(theme)}
      />
      {meetings.error ? <Notice theme={theme} tone="danger" text={meetings.error.message} /> : null}
      {meetings.data && !meetings.data.meetings.length ? (
        <Label theme={theme} muted>
          {query ? strings.list.noMatch : archived ? strings.list.noArchived : strings.list.empty}
        </Label>
      ) : null}
      {meetings.data?.meetings.map((meeting) => (
        <View key={meeting.id} style={{ gap: 8, padding: 12, borderRadius: 8, backgroundColor: theme.colors.surface1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.list.open(meeting.title)}
          onPress={() => setOpenId(meeting.id)}
          style={{ gap: 4 }}
        >
          <Label theme={theme} bold>
            {meeting.title}
          </Label>
          <Label theme={theme} muted size="sm">
            {[new Date(meeting.startedAt).toLocaleString(), clock(meeting.durationSeconds), meeting.participants.join(", "), strings.list.badges[meeting.stage]]
              .filter(Boolean)
              .join(" · ")}
          </Label>
          {meeting.snippet ? (
            <Label theme={theme} muted size="sm">
              {meeting.snippet}
            </Label>
          ) : null}
        </Pressable>
        <MeetingActions
          theme={theme}
          id={meeting.id}
          archived={archived}
          busy={!!status?.jobs.some((j) => j.id === meeting.id) || status?.recording?.id === meeting.id}
        />
        </View>
      ))}
    </View>
  );
}

/** Archive or restore, and delete after a second press. */
function MeetingActions({
  theme,
  id,
  archived,
  busy,
  onDone,
}: {
  theme: PluginTheme;
  id: string;
  archived: boolean;
  busy: boolean;
  onDone?(): void;
}) {
  const strings = useStrings();
  const queryClient = useQueryClient();
  const archive = useRpc(archiveMeetingRpc);
  const remove = useRpc(deleteMeetingRpc);
  const [confirm, setConfirm] = useState(false);
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["meeting-recorder", "list"] });
    onDone?.();
  };
  const archiveMutation = useMutation({ mutationFn: () => archive({ id, archived: !archived }), onSuccess: done });
  const deleteMutation = useMutation({ mutationFn: () => remove({ id }), onSuccess: done });
  const error = archiveMutation.error ?? deleteMutation.error;
  return (
    <View style={{ gap: 6 }}>
      <Row>
        <Button
          theme={theme}
          label={archived ? strings.detail.unarchive : strings.detail.archive}
          disabled={archiveMutation.isPending}
          onPress={() => archiveMutation.mutate()}
        />
        <Button
          theme={theme}
          tone={confirm ? "danger" : "secondary"}
          label={confirm ? strings.detail.confirmDelete : strings.detail.delete}
          disabled={busy || deleteMutation.isPending}
          onPress={() => (confirm ? deleteMutation.mutate() : setConfirm(true))}
        />
        {confirm ? <Button theme={theme} label={strings.detail.cancel} onPress={() => setConfirm(false)} /> : null}
      </Row>
      {error ? <Notice theme={theme} tone="danger" text={error.message} /> : null}
    </View>
  );
}

type DetailProps = Pick<Props, "theme" | "status" | "navigation" | "workspaceId"> & { id: string; back(): void };

function Detail({ theme, id, status, back, navigation, workspaceId }: DetailProps) {
  const strings = useStrings();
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
  const [include, setInclude] = useState<boolean | null>(null);
  const getSettings = useRpc(getSettingsRpc);
  const settings = useQuery({ queryKey: ["meeting-recorder", "settings"], queryFn: () => getSettings({}) });
  const includeTranscript = include ?? settings.data?.settings.output.includeTranscriptInExport ?? false;

  const openConversation = useRpc(openConversationRpc);
  const conversationMutation = useMutation({
    mutationFn: () => openConversation({ id, workspaceId }),
    onSuccess: ({ agentId }) => {
      if (navigation) navigation.openAgent({ agentId });
      else toast.show(strings.detail.created);
    },
  });
  const regenerate = useRpc(regenerateSummaryRpc);
  const retranscribe = useRpc(retranscribeRpc);
  const exportNow = useRpc(exportMeetingRpc);
  const regenerateMutation = useMutation({ mutationFn: () => regenerate({ id }) });
  const retranscribeMutation = useMutation({ mutationFn: () => retranscribe({ id }) });
  const exportMutation = useMutation({ mutationFn: () => exportNow({ id, includeTranscript }), onSuccess: () => refetch() });
  const data = meeting.data;
  const error =
    meeting.error ?? conversationMutation.error ?? regenerateMutation.error ?? retranscribeMutation.error ?? exportMutation.error;

  return (
    <View style={{ gap: 14 }}>
      <Row>
        <Button theme={theme} label={strings.detail.back} onPress={back} />
        {data ? (
          <Button
            theme={theme}
            tone="primary"
            label={conversationMutation.isPending ? strings.detail.opening : strings.detail.work}
            disabled={conversationMutation.isPending || !!job}
            onPress={() => conversationMutation.mutate()}
          />
        ) : null}
        {data ? (
          <Button
            theme={theme}
            label={strings.detail.copy}
            onPress={() => {
              void copyText(showTranscript ? data.transcript : data.summaryMarkdown)
                .then(() => toast.show(strings.detail.copied))
                .catch((e: Error) => toast.error(e.message));
            }}
          />
        ) : null}
      </Row>
      {error ? <Notice theme={theme} tone="danger" text={error.message} /> : null}
      {job ? <Notice theme={theme} tone="warning" text={`${strings.progress[job.detail] ?? job.detail}…`} /> : null}
      {data?.meeting.error ? <Notice theme={theme} tone="danger" text={data.meeting.error} /> : null}
      {data?.meeting.warnings.map((warning) => <Notice key={warning} theme={theme} tone="warning" text={warning} />)}

      {data ? (
        <>
          <Row>
            <Button theme={theme} label={strings.detail.summary} selected={!showTranscript} onPress={() => setShowTranscript(false)} />
            <Button theme={theme} label={strings.detail.transcript} selected={showTranscript} onPress={() => setShowTranscript(true)} />
          </Row>
          {showTranscript ? (
            <Text selectable style={{ color: theme.colors.foreground, fontSize: fontSize(theme, "base"), lineHeight: fontSize(theme, "base") * 1.6 }}>
              {data.transcript || strings.detail.noTranscript}
            </Text>
          ) : (
            <Markdown>{data.summaryMarkdown}</Markdown>
          )}

          <WorkspacePicker view={data} onChanged={(next) => queryClient.setQueryData(key, next)} />

          <Speakers theme={theme} view={data} onRenamed={(next) => queryClient.setQueryData(key, next)} />

          <View style={{ gap: 8 }}>
            <Row>
              <Button
                theme={theme}
                label={strings.detail.regenerate}
                disabled={!!job || !data.meeting.segments.length || regenerateMutation.isPending}
                onPress={() => regenerateMutation.mutate()}
              />
              <Button theme={theme} tone="primary" label={strings.detail.export} disabled={!!job || exportMutation.isPending} onPress={() => exportMutation.mutate()} />
              <Switch accessibilityLabel={strings.detail.include} value={includeTranscript} onValueChange={setInclude} />
              <Label theme={theme} muted>
                {strings.detail.include}
              </Label>
            </Row>
            {(exportMutation.data?.results ?? data.meeting.exports).map((result) => (
              <Notice key={result.destination} theme={theme} tone={result.ok ? "success" : "danger"} text={`${result.destination}: ${result.detail}`} />
            ))}
            <Row>
              {data.meeting.audioFile ? (
                <Button theme={theme} label={strings.detail.retranscribe} disabled={!!job} onPress={() => retranscribeMutation.mutate()} />
              ) : null}
            </Row>
            <MeetingActions theme={theme} id={id} archived={data.meeting.archived} busy={!!job} onDone={back} />
          </View>
        </>
      ) : null}
    </View>
  );
}

/** Which workspace the meeting belongs to; matters when agents only see their own. */
function WorkspacePicker({ view, onChanged }: { view: MeetingView; onChanged(next: MeetingView): void }) {
  const strings = useStrings();
  const list = useRpc(listWorkspacesRpc);
  const assign = useRpc(setMeetingWorkspaceRpc);
  const workspaces = useQuery({ queryKey: ["meeting-recorder", "workspaces"], queryFn: () => list({}) });
  const mutation = useMutation({ mutationFn: assign, onSuccess: onChanged });
  const current = view.meeting.workspaceId ?? "";
  const options = [
    { value: "", label: strings.detail.noWorkspace },
    ...(workspaces.data?.workspaces ?? []).map((w) => ({ value: w.id, label: w.name })),
  ];
  // A workspace that was archived since still shows what the meeting is assigned to.
  if (!options.some((o) => o.value === current)) options.push({ value: current, label: current });
  return (
    <SettingsSelect
      label={strings.detail.workspace}
      error={(workspaces.error ?? mutation.error)?.message ?? null}
      value={current}
      options={options}
      disabled={mutation.isPending}
      onValueChange={(value) => mutation.mutate({ id: view.meeting.id, workspaceId: value || null })}
    />
  );
}

function Speakers({ theme, view, onRenamed }: { theme: PluginTheme; view: MeetingView; onRenamed(next: MeetingView): void }) {
  const strings = useStrings();
  const rename = useRpc(renameSpeakerRpc);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const mutation = useMutation({ mutationFn: rename, onSuccess: onRenamed });
  const speakers = [...new Set(view.meeting.segments.map((s) => s.speaker))];
  if (!speakers.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Label theme={theme} bold>
        {strings.detail.rename}
      </Label>
      {speakers.map((speaker) => (
        <Row key={speaker}>
          <View style={{ minWidth: 120 }}>
            <Label theme={theme} muted>
              {strings.speaker(speaker)}
            </Label>
          </View>
          <TextInput
            accessibilityLabel={strings.detail.nameFor(strings.speaker(speaker))}
            defaultValue={view.meeting.speakerNames[speaker] ?? ""}
            placeholder={strings.detail.realName}
            placeholderTextColor={theme.colors.foregroundMuted}
            onChangeText={(text) => setDrafts((d) => ({ ...d, [speaker]: text }))}
            style={[inputStyle(theme), { flexGrow: 1, minWidth: 140 }]}
          />
          <Button
            theme={theme}
            label={strings.detail.save}
            disabled={drafts[speaker] === undefined || mutation.isPending}
            onPress={() => mutation.mutate({ id: view.meeting.id, speaker, name: drafts[speaker] ?? "" })}
          />
        </Row>
      ))}
      {mutation.error ? <Notice theme={theme} tone="danger" text={mutation.error.message} /> : null}
    </View>
  );
}
