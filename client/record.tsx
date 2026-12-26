import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation } from "@tanstack/react-query";
import { View } from "react-native";
import type { Stage } from "../shared/meeting";
import { pauseRecordingRpc, permissionsRpc, type Status, startRecordingRpc, stopRecordingRpc } from "../shared/rpc";
import { Button, clock, Label, Notice, Row, useStrings } from "./kit";

const STEPS = ["recording", "transcribing", "summarizing", "exporting"] as const;

function Meter({ theme, label, level }: { theme: PluginTheme; label: string; level: number }) {
  return (
    <View style={{ gap: 4 }} accessibilityLabel={`${label}: ${Math.round(level * 100)}%`}>
      <Label theme={theme} muted size="sm">
        {label}
      </Label>
      <View style={{ height: 10, borderRadius: 5, backgroundColor: theme.colors.surface2, overflow: "hidden" }}>
        <View style={{ height: 10, width: `${Math.round(level * 100)}%`, backgroundColor: theme.colors.statusSuccess }} />
      </View>
    </View>
  );
}

function Steps({ theme, current }: { theme: PluginTheme; current: Stage }) {
  const index = STEPS.findIndex((stage) => stage === current);
  const strings = useStrings();
  return (
    <Row>
      {STEPS.map((stage, i) => (
        <Label
          key={stage}
          theme={theme}
          size="sm"
          bold={i === index}
          color={i < index ? theme.colors.statusSuccess : i === index ? theme.colors.foreground : theme.colors.foregroundMuted}
        >
          {`${i < index ? "✓" : i === index ? "●" : "○"} ${strings.stages[stage]}`}
        </Label>
      ))}
    </Row>
  );
}

export function RecordTab({
  theme,
  status,
  error,
  refresh,
  open,
  workspaceId,
}: {
  theme: PluginTheme;
  workspaceId?: string;
  status: Status | undefined;
  error: string | null;
  refresh(): void;
  open(id: string): void;
}) {
  const strings = useStrings();
  const start = useRpc(startRecordingRpc);
  const stop = useRpc(stopRecordingRpc);
  const permissions = useRpc(permissionsRpc);
  const pause = useRpc(pauseRecordingRpc);
  const pauseMutation = useMutation({ mutationFn: (paused: boolean) => pause({ paused }), onSettled: refresh });
  const startMutation = useMutation({ mutationFn: () => start({ workspaceId }), onSettled: refresh });
  const stopMutation = useMutation({ mutationFn: () => stop({}), onSettled: refresh });
  const permissionMutation = useMutation({ mutationFn: () => permissions({ request: true }) });

  const recording = status?.recording;
  const failure = error ?? startMutation.error?.message ?? stopMutation.error?.message ?? pauseMutation.error?.message ?? status?.lastError;
  const granted = permissionMutation.data;

  return (
    <View style={{ gap: 16 }}>
      <View style={{ alignItems: "center", gap: 12, padding: 20, borderRadius: 12, backgroundColor: theme.colors.surface1 }}>
        <Label theme={theme} size="3xl" bold>
          {clock(recording?.seconds ?? 0)}
        </Label>
        {recording ? (
          <Row>
            <Button theme={theme} label={recording.paused ? strings.record.resume : strings.record.pause} disabled={recording.starting || stopMutation.isPending || pauseMutation.isPending} onPress={() => pauseMutation.mutate(!recording.paused)} />
            <Button theme={theme} label={strings.record.stop} disabled={recording.starting || stopMutation.isPending} onPress={() => stopMutation.mutate()} />
          </Row>
        ) : (
          <Button theme={theme} tone="primary" label={strings.record.start} disabled={!status || startMutation.isPending} onPress={() => startMutation.mutate()} />
        )}
        <Label theme={theme} muted size="sm">
          {recording?.starting || startMutation.isPending
            ? strings.record.starting
            : recording?.paused
              ? strings.record.paused
              : strings.record.consent}
        </Label>
      </View>

      {recording && !recording.starting && (
        <View style={{ gap: 10 }}>
          <Meter theme={theme} label={strings.record.mic} level={recording.mic} />
          <Meter theme={theme} label={strings.record.system} level={recording.system} />
          {!recording.paused && (recording.micSilent || recording.systemSilent) ? (
            <Label theme={theme} muted size="sm">
              {[recording.micSilent && strings.record.noMic, recording.systemSilent && strings.record.noSystem].filter(Boolean).join(" ")}
            </Label>
          ) : null}
          <Steps theme={theme} current="recording" />
        </View>
      )}

      {status?.jobs.map((job) => (
        <View key={job.id} style={{ gap: 8, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border }}>
          <Label theme={theme} bold>
            {job.title}
          </Label>
          <Steps theme={theme} current={job.stage} />
          <Label theme={theme} muted size="sm">
            {`${strings.progress[job.detail] ?? job.detail}${job.progress === null ? "" : ` (${Math.round(job.progress * 100)}%)`}`}
          </Label>
        </View>
      ))}

      {failure ? <Notice theme={theme} tone="danger" text={failure} /> : null}

      {status?.lastFinishedId && !status.jobs.length && !recording ? (
        <Row>
          <Button theme={theme} label={strings.record.openLast} onPress={() => open(status.lastFinishedId!)} />
        </Row>
      ) : null}

      <Row>
        <Button theme={theme} label={strings.record.checkPermissions} disabled={permissionMutation.isPending} onPress={() => permissionMutation.mutate()} />
      </Row>
      {granted ? (
        <Notice
          theme={theme}
          tone={granted.microphone === "granted" && granted.screenRecording === "granted" ? "success" : "warning"}
          text={strings.record.permissions(granted.microphone, granted.screenRecording)}
        />
      ) : null}
      {permissionMutation.error ? <Notice theme={theme} tone="danger" text={permissionMutation.error.message} /> : null}
    </View>
  );
}
