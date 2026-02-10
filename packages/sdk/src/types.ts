import type { ExternalInterface } from "./protocol.js";

export interface AnalysisRequest {
  interface: Extract<ExternalInterface, "ANALYSIS_REQUEST">;
  traceId: string;
  context: unknown;
}

export interface AnalysisResponse {
  interface: Extract<ExternalInterface, "ANALYSIS_RESPONSE">;
  traceId: string;
  result: unknown;
}

export interface ToolInvokeRequest {
  interface: Extract<ExternalInterface, "TOOL_INVOKE">;
  traceId: string;
  toolName: string;
  input: unknown;
}

export interface ToolResult {
  interface: Extract<ExternalInterface, "TOOL_RESULT">;
  traceId: string;
  toolName: string;
  output: unknown;
}
