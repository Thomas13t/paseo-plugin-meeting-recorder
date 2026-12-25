import type { PluginClientContext } from "@getpaseo/plugin/client";
import { MeetingRecorderPanel } from "./client/panel";

export default function contribute(client: PluginClientContext) {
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
