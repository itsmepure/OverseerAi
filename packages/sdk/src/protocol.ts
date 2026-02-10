export const EXTERNAL_AGENT_PROTOCOL_VERSION = "1.0.0" as const;

export type ExternalInterface =
  | "ANALYSIS_REQUEST"
  | "ANALYSIS_RESPONSE"
  | "TOOL_INVOKE"
  | "TOOL_RESULT";
