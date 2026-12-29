import { type PluginHostProps, type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { STRINGS } from "../shared/i18n";
import { getSettingsRpc, getStatusRpc } from "../shared/rpc";
import { Button, Row, StringsContext } from "./kit";
import { MeetingsTab } from "./meetings";
import { RecordTab } from "./record";
import { SettingsTab } from "./settings";

const TABS = ["record", "meetings", "settings"] as const;

/** Used both as a workspace panel and as the screen behind the sidebar item. */
type Props = Pick<PluginHostProps, "theme" | "layout"> & {
  navigation?: PluginScreenProps["navigation"];
  /** Set when shown inside a workspace: conversations are created there. */
  workspaceId?: string;
};

export function MeetingRecorderPanel({ theme, layout, navigation, workspaceId }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("record");
  const [openId, setOpenId] = useState<string | null>(null);
  const getStatus = useRpc(getStatusRpc);
  const status = useQuery({
    queryKey: ["meeting-recorder", "status"],
    queryFn: () => getStatus({}),
    refetchInterval: (query) => (query.state.data?.recording || query.state.data?.jobs.length ? 500 : 3000),
  });
  const getSettings = useRpc(getSettingsRpc);
  const settings = useQuery({ queryKey: ["meeting-recorder", "settings"], queryFn: () => getSettings({}) });
  const strings = STRINGS[settings.data?.settings.ui.language ?? "en"];
  const padding = layout.compact ? 16 : 24;
  return (
    <StringsContext.Provider value={strings}>
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={{ padding, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <Row>
          {TABS.map((id) => (
            <Button key={id} theme={theme} label={strings.tabs[id]} selected={tab === id} onPress={() => setTab(id)} />
          ))}
        </Row>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding, gap: 16 }} keyboardShouldPersistTaps="handled">
        {tab === "record" && (
          <RecordTab
            theme={theme}
            workspaceId={workspaceId}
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
          <MeetingsTab
            theme={theme}
            status={status.data}
            openId={openId}
            setOpenId={setOpenId}
            navigation={navigation}
            workspaceId={workspaceId}
            openSettings={() => setTab("settings")}
          />
        )}
        {tab === "settings" && <SettingsTab theme={theme} />}
      </ScrollView>
    </View>
    </StringsContext.Provider>
  );
}
