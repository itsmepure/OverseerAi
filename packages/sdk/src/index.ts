export { EXTERNAL_AGENT_PROTOCOL_VERSION, type ExternalInterface } from "./protocol.js";

export type {
  AnalysisRequest,
  AnalysisResponse,
  ToolInvokeRequest,
  ToolResult
} from "./types.js";

export {
  protocolSchema,
  analysisRequestSchema,
  analysisResponseSchema,
  toolInvokeRequestSchema,
  toolResultSchema
} from "./schemas.js";

export {
  createExternalAgent,
  type AnalyzeHandler,
  type ToolHandler,
  type ExternalAgentDefinition,
  type CreateExternalAgentInput
} from "./createExternalAgent.js";
