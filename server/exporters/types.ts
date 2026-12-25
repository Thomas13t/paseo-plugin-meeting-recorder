import type { Settings } from "../../shared/settings";

export interface ExportOptions {
  output: Settings["output"];
  includeTranscript: boolean;
}
