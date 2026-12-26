import type { Meeting } from "../shared/meeting";
import type { AgentAccess } from "../shared/settings";

/** Set on agents the user opened on a meeting: that meeting stays readable to them. */
export const MEETING_METADATA_KEY = "meeting-recorder.meeting";

export interface ReadingAgent {
  workspaceId: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Limits what the agent tools return. It guards against unintended reading, not against an agent
 * that opens the meeting files itself.
 */
export function canRead(meeting: Pick<Meeting, "id" | "workspaceId">, access: AgentAccess, agent: ReadingAgent): boolean {
  if (agent.metadata?.[MEETING_METADATA_KEY] === meeting.id) return true;
  if (access === "all") return true;
  if (access === "off") return false;
  return meeting.workspaceId !== null && meeting.workspaceId === agent.workspaceId;
}
