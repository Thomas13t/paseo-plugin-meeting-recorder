import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { MeetingRecorderPanel } from "./client/panel";

function RecorderItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow icon="Mic" active={currentScreen?.screenId === "main"} onPress={() => openScreen({ screenId: "main" })} />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "main", title: "Meeting Recorder", Component: MeetingRecorderPanel });
  client.addSidebarHeaderItem({ id: "main", title: "Meeting Recorder", Component: RecorderItem });
  client.addWorkspacePanel({
    id: "recorder",
    title: "Meeting Recorder",
    icon: "Mic",
    locations: ["workspace", "explorer"],
    Component: MeetingRecorderPanel,
  });
  client.addCommandCenterItem({
    id: "open-recorder",
    title: "Apri Meeting Recorder",
    icon: "Mic",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "recorder" });
    },
  });
  return () => {};
}
