import { EXTERNAL_AGENT_PROTOCOL_VERSION, type ExternalInterface } from "./protocol.js";
import type {
  AnalysisRequest,
  AnalysisResponse,
  ToolInvokeRequest,
  ToolResult
} from "./types.js";

export type AnalyzeHandler = (
  request: AnalysisRequest
) => AnalysisResponse | Promise<AnalysisResponse>;

export type ToolHandler = (
  request: ToolInvokeRequest
) => ToolResult | Promise<ToolResult>;

export interface ExternalAgentDefinition {
  agentId: string;
  protocolVersion: typeof EXTERNAL_AGENT_PROTOCOL_VERSION;
  interfaces: ExternalInterface[];
  capabilities: {
    analysis: boolean;
    tools: string[];
  };
  handlers: {
    analyze?: AnalyzeHandler;
    tools: Record<string, ToolHandler>;
  };
}

export interface CreateExternalAgentInput {
  agentId: string;
  analyze?: AnalyzeHandler;
  tools?: Record<string, ToolHandler>;
}

export function createExternalAgent(input: CreateExternalAgentInput): ExternalAgentDefinition {
  const tools = input.tools ?? {};
  const hasAnalysis = typeof input.analyze === "function";
  const hasTools = Object.keys(tools).length > 0;

  const interfaces: ExternalInterface[] = [];
  if (hasAnalysis) {
    interfaces.push("ANALYSIS_REQUEST", "ANALYSIS_RESPONSE");
  }
  if (hasTools) {
    interfaces.push("TOOL_INVOKE", "TOOL_RESULT");
  }

  return {
    agentId: input.agentId,
    protocolVersion: EXTERNAL_AGENT_PROTOCOL_VERSION,
    interfaces,
    capabilities: {
      analysis: hasAnalysis,
      tools: Object.keys(tools)
    },
    handlers: {
      ...(hasAnalysis ? { analyze: input.analyze } : {}),
      tools
    }
  };
}
