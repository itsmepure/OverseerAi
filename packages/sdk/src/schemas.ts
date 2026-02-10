import { EXTERNAL_AGENT_PROTOCOL_VERSION } from "./protocol.js";

export const protocolSchema = {
  name: "Overseer External Agent Protocol",
  version: EXTERNAL_AGENT_PROTOCOL_VERSION,
  interfaces: ["ANALYSIS_REQUEST", "ANALYSIS_RESPONSE", "TOOL_INVOKE", "TOOL_RESULT"]
} as const;

export const analysisRequestSchema = {
  type: "object",
  additionalProperties: false,
  required: ["interface", "traceId", "context"],
  properties: {
    interface: { const: "ANALYSIS_REQUEST" },
    traceId: { type: "string" },
    context: { type: "unknown" }
  }
} as const;

export const analysisResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["interface", "traceId", "result"],
  properties: {
    interface: { const: "ANALYSIS_RESPONSE" },
    traceId: { type: "string" },
    result: { type: "unknown" }
  }
} as const;

export const toolInvokeRequestSchema = {
  type: "object",
  additionalProperties: false,
  required: ["interface", "traceId", "toolName", "input"],
  properties: {
    interface: { const: "TOOL_INVOKE" },
    traceId: { type: "string" },
    toolName: { type: "string" },
    input: { type: "unknown" }
  }
} as const;

export const toolResultSchema = {
  type: "object",
  additionalProperties: false,
  required: ["interface", "traceId", "toolName", "output"],
  properties: {
    interface: { const: "TOOL_RESULT" },
    traceId: { type: "string" },
    toolName: { type: "string" },
    output: { type: "unknown" }
  }
} as const;
