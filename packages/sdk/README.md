# @overseer/sdk

`@overseer/sdk` is a protocol-first package for defining how future external agents communicate with OverseerAi.

This package is a contract and specification layer only.
It does not run servers, does not execute workflows, and does not access OverseerAi internals.

## What Is an External Agent

An External Agent is a third-party component that responds to OverseerAi protocol messages for analysis or tool-like computation.

External Agents are expected to implement protocol-compatible handlers and return data in the declared request/response shapes.

## What an External Agent Can Do

- Receive `ANALYSIS_REQUEST` payloads and return `ANALYSIS_RESPONSE`
- Receive `TOOL_INVOKE` payloads and return `TOOL_RESULT`
- Use `traceId` for deterministic request/response correlation
- Describe supported interfaces and tools through a static agent definition

## What an External Agent Can NEVER Do

- Emit `TASK_*` commands
- Emit `DECISION_*` commands
- Access OverseerAi memory, bus, or runtime engine internals
- Bypass governance, permissions, or guard policies
- Assume execution authority in OverseerAi

## Protocol Versioning

Current protocol version is exported as `EXTERNAL_AGENT_PROTOCOL_VERSION`.

Any breaking change in request/response contracts or interface semantics must be accompanied by a protocol version update.

## Pseudo Usage Example (Not Runnable)

```ts
import {
  createExternalAgent,
  EXTERNAL_AGENT_PROTOCOL_VERSION,
  type AnalysisRequest,
  type AnalysisResponse,
  type ToolInvokeRequest,
  type ToolResult
} from "@overseer/sdk";

const agent = createExternalAgent({
  agentId: "quant-agent",
  analyze(request: AnalysisRequest): AnalysisResponse {
    return {
      interface: "ANALYSIS_RESPONSE",
      traceId: request.traceId,
      result: {
        summary: "Risk remains within policy bounds"
      }
    };
  },
  tools: {
    CALCULATE(request: ToolInvokeRequest): ToolResult {
      return {
        interface: "TOOL_RESULT",
        traceId: request.traceId,
        toolName: request.toolName,
        output: {
          status: "ok"
        }
      };
    }
  }
});

agent.protocolVersion === EXTERNAL_AGENT_PROTOCOL_VERSION;
```

## Governance and Security Boundary

`@overseer/sdk` defines message contracts only.

Enforcement of permissions, quotas, guard rules, and routing remains in OverseerAi core (`ExternalAgentGateway`, `CommandBus`, `GuardAgent`, and related governance modules).

See OverseerAi core project for runtime behavior and enforcement details.
