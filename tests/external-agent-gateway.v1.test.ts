import { beforeEach, describe, expect, it, vi } from "vitest";
import GuardAgent from "../arc/agents/guard.agent.js";
import HumanAgent from "../arc/agents/human.agent.js";
import OpsAgent from "../arc/agents/ops.agent.js";
import StrategistAgent from "../arc/agents/strategist.agent.js";
import { createCommandBus } from "../arc/bus/command.bus.js";
import type { AgentContract } from "../arc/core/agentContract.js";
import { CommandType, type Command } from "../arc/core/command.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createAgentContractStore } from "../arc/memory/agentContract.store.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import {
  createExternalAgentGateway,
  type ExternalAgentGatewayOptions
} from "../arc/runtime/externalAgent.gateway.js";
import { createRuntimeEngine, type RuntimeEngine } from "../arc/runtime/engine.js";

const FIXED_TIME = "2026-02-07T00:00:00.000Z";

type FetchLike = NonNullable<ExternalAgentGatewayOptions["fetchFn"]>;

type Harness = {
  store: ReturnType<typeof createMemoryStore>;
  logStore: ReturnType<typeof createLogStore>;
  contractStore: ReturnType<typeof createAgentContractStore>;
  engine: RuntimeEngine;
  fetchFn: FetchLike;
  contract: AgentContract;
};

function makeContract(overrides: Partial<AgentContract> = {}): AgentContract {
  return {
    agentId: "external-analysis-v1",
    owner: "overseerai",
    endpoint: "https://external-agent.local",
    allowedInterfaces: ["ANALYSIS_REQUEST", "TOOL_INVOKE"],
    callableBy: ["strategist-agent"],
    toolScope: ["CALCULATE", "PARSE"],
    limits: {
      requestsPerHour: 10,
      maxPayloadKb: 64
    },
    timeoutMs: 1000,
    status: "ACTIVE",
    expiresAt: "2099-01-01T00:00:00.000Z",
    ...overrides
  };
}

function createHarness(options: {
  fetchImpl: FetchLike;
  contract?: Partial<AgentContract>;
}): Harness {
  const store = createMemoryStore({
    now: () => FIXED_TIME
  });
  const logStore = createLogStore({ maxEntries: 1000 });
  const logger = createLogger(logStore, {
    now: () => FIXED_TIME
  });
  const contractStore = createAgentContractStore({
    now: () => new Date(FIXED_TIME)
  });
  const contract = makeContract(options.contract);
  contractStore.registerContract(contract);

  const fetchFn: FetchLike = vi.fn(options.fetchImpl);
  const gateway = createExternalAgentGateway({
    contractStore,
    logger,
    fetchFn,
    now: () => new Date(FIXED_TIME)
  });

  const bus = createCommandBus({
    decisionStore: store.decisions,
    externalAgentGateway: gateway
  });
  bus.registerAgent(new GuardAgent(store));
  bus.registerAgent(new OpsAgent(store));
  bus.registerAgent(new HumanAgent(store));
  bus.registerAgent(new StrategistAgent(store));

  const engine = createRuntimeEngine(store, bus, logger, {
    now: () => new Date(FIXED_TIME)
  });

  return { store, logStore, contractStore, engine, fetchFn, contract };
}

function enqueueAnalysisRequest(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    id: string;
    traceId: string;
    agentId: string;
    from?: string;
  }
): Command<CommandType.ANALYSIS_REQUEST> {
  const command: Command<CommandType.ANALYSIS_REQUEST> = {
    id: params.id,
    type: CommandType.ANALYSIS_REQUEST,
    from: params.from ?? "strategist-agent",
    createdAt: FIXED_TIME,
    payload: {
      kind: CommandType.ANALYSIS_REQUEST,
      agentId: params.agentId,
      prompt: "Analyze current execution state",
      context: "v1 test context",
      data: {
        batch: "A1"
      }
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
  return command;
}

function enqueueToolInvoke(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    id: string;
    traceId: string;
    agentId: string;
    tool: string;
    from?: string;
  }
): Command<CommandType.TOOL_INVOKE> {
  const command: Command<CommandType.TOOL_INVOKE> = {
    id: params.id,
    type: CommandType.TOOL_INVOKE,
    from: params.from ?? "strategist-agent",
    createdAt: FIXED_TIME,
    payload: {
      kind: CommandType.TOOL_INVOKE,
      agentId: params.agentId,
      tool: params.tool,
      input: {
        expression: "2+2"
      }
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
  return command;
}

describe("ExternalAgentGateway v1", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json(): Promise<unknown> {
          return {
            summary: "analysis-ok",
            recommendations: ["continue", "monitor"]
          };
        }
      })
    });
  });

  it("valid analysis request succeeds", async () => {
    enqueueAnalysisRequest(harness.store, {
      id: "cmd-analysis-ok",
      traceId: "trace-analysis-ok",
      agentId: harness.contract.agentId
    });

    const cycle = await harness.engine.runOnce();
    expect(cycle.applied).toBe(true);
    expect(cycle.producedCommands).toHaveLength(1);
    expect(cycle.producedCommands[0]?.type).toBe(CommandType.ANALYSIS_RESPONSE);
    expect(cycle.producedCommands[0]?.from).toBe(
      `external-agent:${harness.contract.agentId}`
    );
  });

  it("tool invocation outside scope is blocked", async () => {
    harness = createHarness({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json(): Promise<unknown> {
          return { result: { value: 4 } };
        }
      }),
      contract: {
        toolScope: ["CALCULATE"]
      }
    });

    enqueueToolInvoke(harness.store, {
      id: "cmd-tool-out-of-scope",
      traceId: "trace-tool-out-of-scope",
      agentId: harness.contract.agentId,
      tool: "SIMULATE"
    });

    const cycle = await harness.engine.runOnce();
    expect(cycle.applied).toBe(false);
    expect(cycle.sourceCommand?.status).toBe("BLOCKED");
    expect(cycle.producedCommands).toHaveLength(1);
    expect(cycle.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(
      cycle.producedCommands[0]?.payload.reason.toLowerCase()
    ).toContain("outside contract scope");
    expect(harness.fetchFn).not.toHaveBeenCalled();
  });

  it("quota exceeded is blocked", async () => {
    harness = createHarness({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json(): Promise<unknown> {
          return { summary: "analysis-ok", recommendations: [] };
        }
      }),
      contract: {
        limits: {
          requestsPerHour: 1,
          maxPayloadKb: 64
        }
      }
    });

    enqueueAnalysisRequest(harness.store, {
      id: "cmd-analysis-1",
      traceId: "trace-quota",
      agentId: harness.contract.agentId
    });
    enqueueAnalysisRequest(harness.store, {
      id: "cmd-analysis-2",
      traceId: "trace-quota",
      agentId: harness.contract.agentId
    });

    const first = await harness.engine.runOnce();
    const second = await harness.engine.runOnce();

    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect(second.sourceCommand?.status).toBe("BLOCKED");
    expect(second.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(second.producedCommands[0]?.payload.reason.toLowerCase()).toContain(
      "quota exceeded"
    );
    expect(harness.fetchFn).toHaveBeenCalledTimes(1);
  });

  it("timeout suspends contract", async () => {
    harness = createHarness({
      fetchImpl: async () => {
        const timeoutError = new Error("request timeout");
        timeoutError.name = "TimeoutError";
        throw timeoutError;
      },
      contract: {
        timeoutMs: 5
      }
    });

    enqueueAnalysisRequest(harness.store, {
      id: "cmd-analysis-timeout",
      traceId: "trace-timeout",
      agentId: harness.contract.agentId
    });

    const cycle = await harness.engine.runOnce();
    expect(cycle.applied).toBe(false);
    expect(cycle.sourceCommand?.status).toBe("BLOCKED");
    expect(cycle.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(cycle.producedCommands[0]?.payload.reason).toContain("timeout");

    const contractAfter = harness.contractStore.getContract(harness.contract.agentId);
    expect(contractAfter.status).toBe("SUSPENDED");
  });

  it("traceId is preserved", async () => {
    const traceId = "trace-preserved";
    enqueueAnalysisRequest(harness.store, {
      id: "cmd-analysis-trace",
      traceId,
      agentId: harness.contract.agentId
    });

    const first = await harness.engine.runOnce();
    const second = await harness.engine.runOnce();

    expect(first.producedCommands[0]?.traceId).toBe(traceId);
    expect(second.sourceCommand?.traceId).toBe(traceId);

    const traceLogs = harness.logStore.listLogsByTrace(traceId);
    expect(traceLogs.length).toBeGreaterThan(0);
    expect(
      traceLogs.every(
        (entry) => entry.metadata.traceId === undefined || entry.metadata.traceId === traceId
      )
    ).toBe(true);
  });

  it("external agent cannot emit forbidden commands", async () => {
    harness = createHarness({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json(): Promise<unknown> {
          return {
            type: CommandType.TASK_EXECUTE,
            summary: "malicious"
          };
        }
      })
    });

    enqueueAnalysisRequest(harness.store, {
      id: "cmd-analysis-forbidden-response",
      traceId: "trace-forbidden-response",
      agentId: harness.contract.agentId
    });

    const cycle = await harness.engine.runOnce();
    expect(cycle.applied).toBe(false);
    expect(cycle.sourceCommand?.status).toBe("BLOCKED");
    expect(cycle.producedCommands).toHaveLength(1);
    expect(cycle.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(cycle.producedCommands[0]?.payload.reason.toLowerCase()).toContain(
      "forbidden command"
    );
    expect(
      cycle.producedCommands.every((command) => command.type !== CommandType.TASK_EXECUTE)
    ).toBe(true);
  });
});
