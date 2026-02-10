import {
  createExternalAgent,
  type AnalysisRequest,
  type AnalysisResponse,
  type ToolInvokeRequest,
  type ToolResult
} from "../packages/sdk/src/index.js";

function toObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

const agent = createExternalAgent({
  agentId: "quant-agent-v1",
  analyze(request: AnalysisRequest): AnalysisResponse {
    const context = toObject(request.context);
    const focus = typeof context?.focus === "string" ? context.focus : "general";

    return {
      interface: "ANALYSIS_RESPONSE",
      traceId: request.traceId,
      result: {
        summary: `Analysis complete for ${focus}`,
        recommendations: [
          "Validate assumptions against latest public data",
          "Run scenario simulation before execution"
        ]
      }
    };
  },
  tools: {
    CALCULATE(request: ToolInvokeRequest): ToolResult {
      const input = toObject(request.input);
      if (!input) {
        return {
          interface: "TOOL_RESULT",
          traceId: request.traceId,
          toolName: request.toolName,
          output: { error: "input must be an object" }
        };
      }

      const left = Number(input.left ?? 0);
      const right = Number(input.right ?? 0);
      const operation = String(input.operation ?? "add");

      let output: unknown;
      if (operation === "add") {
        output = { value: left + right };
      } else if (operation === "subtract") {
        output = { value: left - right };
      } else if (operation === "multiply") {
        output = { value: left * right };
      } else if (operation === "divide") {
        output = right === 0 ? { error: "division by zero" } : { value: left / right };
      } else {
        output = { error: `unsupported operation '${operation}'` };
      }

      return {
        interface: "TOOL_RESULT",
        traceId: request.traceId,
        toolName: request.toolName,
        output
      };
    },
    SIMULATE(request: ToolInvokeRequest): ToolResult {
      const input = toObject(request.input);
      if (!input) {
        return {
          interface: "TOOL_RESULT",
          traceId: request.traceId,
          toolName: request.toolName,
          output: { riskScore: 0, outcome: "insufficient-input" }
        };
      }

      const scenario = String(input.scenario ?? "baseline");
      const load = Number(input.load ?? 1);
      const riskScore = Math.max(0, Math.min(100, Math.round(load * 20)));

      return {
        interface: "TOOL_RESULT",
        traceId: request.traceId,
        toolName: request.toolName,
        output: {
          scenario,
          riskScore,
          outcome: riskScore >= 70 ? "high-risk" : "acceptable"
        }
      };
    }
  }
});

const analysisResult = await agent.handlers.analyze?.({
  interface: "ANALYSIS_REQUEST",
  traceId: "trace-quant-analysis",
  context: { focus: "portfolio-risk" }
});

const calculationResult = await agent.handlers.tools.CALCULATE({
  interface: "TOOL_INVOKE",
  traceId: "trace-quant-calc",
  toolName: "CALCULATE",
  input: { left: 12, right: 3, operation: "divide" }
});

const simulationResult = await agent.handlers.tools.SIMULATE({
  interface: "TOOL_INVOKE",
  traceId: "trace-quant-sim",
  toolName: "SIMULATE",
  input: { scenario: "high-volatility", load: 4 }
});

console.log(
  JSON.stringify(
    {
      agentId: agent.agentId,
      protocolVersion: agent.protocolVersion,
      interfaces: agent.interfaces,
      capabilities: agent.capabilities,
      analysisResult,
      calculationResult,
      simulationResult
    },
    null,
    2
  )
);
