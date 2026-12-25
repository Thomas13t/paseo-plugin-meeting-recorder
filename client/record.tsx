import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation } from "@tanstack/react-query";
import { View } from "react-native";
import type { Stage } from "../shared/meeting";
import { permissionsRpc, type Status, startRecordingRpc, stopRecordingRpc } from "../shared/rpc";
import { Button, clock, Label, Notice, Row } from "./kit";

const STEPS: [Stage, string][] = [
  ["recording", "Registrazione"],
  ["transcribing", "Trascrizione"],
  ["summarizing", "Riassunto"],
  ["exporting", "Esportazione"],
];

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
  const index = STEPS.findIndex(([stage]) => stage === current);
  return (
    <Row>
      {STEPS.map(([stage, label], i) => (
        <Label
          key={stage}
          theme={theme}
          size="sm"
          bold={i === index}
          color={i < index ? theme.colors.statusSuccess : i === index ? theme.colors.foreground : theme.colors.foregroundMuted}
        >
          {`${i < index ? "✓" : i === index ? "●" : "○"} ${label}`}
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
}: {
  theme: PluginTheme;
  status: Status | undefined;
  error: string | null;
  refresh(): void;
  open(id: string): void;
}) {
  const start = useRpc(startRecordingRpc);
  const stop = useRpc(stopRecordingRpc);
  const permissions = useRpc(permissionsRpc);
  const startMutation = useMutation({ mutationFn: () => start({}), onSettled: refresh });
  const stopMutation = useMutation({ mutationFn: () => stop({}), onSettled: refresh });
  const permissionMutation = useMutation({ mutationFn: () => permissions({ request: true }) });

  const recording = status?.recording;
  const failure = error ?? startMutation.error?.message ?? stopMutation.error?.message ?? status?.lastError;
  const granted = permissionMutation.data;

  return (
    <View style={{ gap: 16 }}>
      <View style={{ alignItems: "center", gap: 12, padding: 20, borderRadius: 12, backgroundColor: theme.colors.surface1 }}>
        <Label theme={theme} size="3xl" bold>
          {clock(recording?.seconds ?? 0)}
        </Label>
        {recording ? (
          <Button theme={theme} tone="danger" label="■ Ferma registrazione" disabled={recording.starting || stopMutation.isPending} onPress={() => stopMutation.mutate()} />
        ) : (
          <Button theme={theme} tone="primary" label="● Avvia registrazione" disabled={!status || startMutation.isPending} onPress={() => startMutation.mutate()} />
        )}
        <Label theme={theme} muted size="sm">
          {recording?.starting || startMutation.isPending
            ? "Avvio in corso… controlla eventuali richieste di permesso di macOS."
            : "Informa i partecipanti prima di registrare. Con le cuffie i parlanti si distinguono meglio."}
        </Label>
      </View>

      {recording && !recording.starting && (
        <View style={{ gap: 10 }}>
          <Meter theme={theme} label="Microfono (Tu)" level={recording.mic} />
          <Meter theme={theme} label="Audio di sistema (Partecipanti)" level={recording.system} />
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
            {job.progress === null ? job.detail : `${job.detail} (${Math.round(job.progress * 100)}%)`}
          </Label>
        </View>
      ))}

      {failure ? <Notice theme={theme} tone="danger" text={failure} /> : null}

      {status?.lastFinishedId && !status.jobs.length && !recording ? (
        <Row>
          <Button theme={theme} label="Apri l'ultima riunione" onPress={() => open(status.lastFinishedId!)} />
        </Row>
      ) : null}

      <Row>
        <Button theme={theme} label="Verifica permessi macOS" disabled={permissionMutation.isPending} onPress={() => permissionMutation.mutate()} />
      </Row>
      {granted ? (
        <Notice
          theme={theme}
          tone={granted.microphone === "granted" && granted.screenRecording === "granted" ? "success" : "warning"}
          text={`Microfono: ${granted.microphone} · Registrazione schermo e audio: ${granted.screenRecording}`}
        />
      ) : null}
      {permissionMutation.error ? <Notice theme={theme} tone="danger" text={permissionMutation.error.message} /> : null}
    </View>
  );
}
