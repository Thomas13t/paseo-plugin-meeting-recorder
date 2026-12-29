import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { createWorkspaceRpc, listWorkspacesRpc } from "../shared/rpc";
import { Button, fontSize, Label, Notice, Row, useStrings } from "./kit";

const VISIBLE = 8;

export const inputStyle = (theme: PluginTheme) => ({
  color: theme.colors.foreground,
  fontSize: fontSize(theme, "base"),
  borderWidth: 1,
  borderColor: theme.colors.border,
  borderRadius: 8,
  paddingHorizontal: 10,
  paddingVertical: 8,
});

export function useWorkspaceList() {
  const list = useRpc(listWorkspacesRpc);
  return useQuery({ queryKey: ["meeting-recorder", "workspaces"], queryFn: () => list({}) });
}

/** Search workspaces by name, pick one, or create a new one with the typed name. */
export function WorkspacePicker({
  theme,
  title,
  noneLabel,
  currentId,
  busy,
  onPick,
  onCancel,
}: {
  theme: PluginTheme;
  title: string;
  /** The choice that stands for no workspace. */
  noneLabel: string;
  currentId?: string | null;
  busy?: boolean;
  onPick(workspaceId: string | null): void;
  onCancel(): void;
}) {
  const strings = useStrings();
  const [query, setQuery] = useState("");
  const workspaces = useWorkspaceList();
  const queryClient = useQueryClient();
  const create = useRpc(createWorkspaceRpc);
  const creation = useMutation({
    mutationFn: (name: string) => create({ name }),
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: ["meeting-recorder", "workspaces"] });
      onPick(id);
    },
  });
  const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const matches = (workspaces.data?.workspaces ?? [])
    .filter((w) => terms.every((term) => fold(`${w.name} ${w.project}`).includes(term)))
    .sort((a, b) => Number(b.id === currentId) - Number(a.id === currentId));
  const name = query.trim();
  const disabled = busy || creation.isPending;
  const error = workspaces.error ?? creation.error;
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border }}>
      <Label theme={theme} bold>
        {title}
      </Label>
      <TextInput
        accessibilityLabel={strings.picker.search}
        placeholder={strings.picker.search}
        placeholderTextColor={theme.colors.foregroundMuted}
        onChangeText={setQuery}
        style={inputStyle(theme)}
      />
      <Row>
        <Button
          theme={theme}
          tone="primary"
          label={name ? strings.picker.createNamed(name) : strings.picker.create}
          disabled={disabled || !name}
          onPress={() => creation.mutate(name)}
        />
        {!name ? (
          <Label theme={theme} muted size="sm">
            {strings.picker.typeName}
          </Label>
        ) : null}
      </Row>
      <Button theme={theme} label={noneLabel} disabled={disabled} onPress={() => onPick(null)} />
      {matches.slice(0, VISIBLE).map((w) => (
        <Button
          key={w.id}
          theme={theme}
          selected={w.id === currentId}
          label={w.project && w.project !== w.name ? `${w.name} · ${w.project}` : w.name}
          disabled={disabled}
          onPress={() => onPick(w.id)}
        />
      ))}
      {matches.length > VISIBLE ? (
        <Label theme={theme} muted size="sm">
          {strings.picker.more(matches.length - VISIBLE)}
        </Label>
      ) : null}
      {error ? <Notice theme={theme} tone="danger" text={error.message} /> : null}
      <Row>
        <Button theme={theme} label={strings.detail.cancel} onPress={onCancel} />
      </Row>
    </View>
  );
}
