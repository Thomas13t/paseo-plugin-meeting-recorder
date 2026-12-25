import { type PluginHostProps, useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { getStatusRpc } from "../shared/rpc";
import { Button, Row } from "./kit";
import { MeetingsTab } from "./meetings";
import { RecordTab } from "./record";
import { SettingsTab } from "./settings";

const TABS = [
  ["record", "Registra"],
  ["meetings", "Riunioni"],
  ["settings", "Impostazioni"],
] as const;

/** Used both as a workspace panel and as the screen behind the sidebar item. */
export function MeetingRecorderPanel({ theme, layout }: Pick<PluginHostProps, "theme" | "layout">) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("record");
  const [openId, setOpenId] = useState<string | null>(null);
  const getStatus = useRpc(getStatusRpc);
  const status = useQuery({
    queryKey: ["meeting-recorder", "status"],
    queryFn: () => getStatus({}),
    refetchInterval: (query) => (query.state.data?.recording || query.state.data?.jobs.length ? 500 : 3000),
  });
  const padding = layout.compact ? 16 : 24;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={{ padding, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <Row>
          {TABS.map(([id, label]) => (
            <Button key={id} theme={theme} label={label} selected={tab === id} onPress={() => setTab(id)} />
          ))}
        </Row>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding, gap: 16 }} keyboardShouldPersistTaps="handled">
        {tab === "record" && (
          <RecordTab
            theme={theme}
            status={status.data}
            error={status.error?.message ?? null}
            refresh={() => void status.refetch()}
            open={(id) => {
              setOpenId(id);
              setTab("meetings");
            }}
          />
        )}
        {tab === "meetings" && (
          <MeetingsTab theme={theme} status={status.data} openId={openId} setOpenId={setOpenId} />
        )}
        {tab === "settings" && <SettingsTab theme={theme} />}
      </ScrollView>
    </View>
  );
}
