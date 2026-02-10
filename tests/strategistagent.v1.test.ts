import { beforeEach, describe, expect, it } from "vitest";
import GuardAgent from "../arc/agents/guard.agent.js";
import HumanAgent from "../arc/agents/human.agent.js";
import OpsAgent from "../arc/agents/ops.agent.js";
import StrategistAgent from "../arc/agents/strategist.agent.js";
import { createCommandBus } from "../arc/bus/command.bus.js";
import { CommandType, makeId, nowISO, type Command } from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import { createRuntimeEngine, type RuntimeEngine } from "../arc/runtime/engine.js";

const FIXED_TIME = "2026-02-07T00:00:00.000Z";
const MAX_CYCLES = 20;

type Harness = {
  store: ReturnType<typeof createMemoryStore>;
  logStore: ReturnType<typeof createLogStore>;
  engine: RuntimeEngine;
};

function createHarness(): Harness {
  const store = createMemoryStore({
    now: () => FIXED_TIME
  });
  const logStore = createLogStore({ maxEntries: 1000 });
  const logger = createLogger(logStore, {
    now: () => FIXED_TIME
  });
  const bus = createCommandBus({
    decisionStore: store.decisions
  });

  bus.registerAgent(new GuardAgent(store));
  bus.registerAgent(new OpsAgent(store));
  bus.registerAgent(new HumanAgent(store));
  bus.registerAgent(new StrategistAgent(store));

  const engine = createRuntimeEngine(store, bus, logger, {
    now: () => new Date(FIXED_TIME)
  });

  return { store, logStore, engine };
}

function enqueueSystemTick(
  store: ReturnType<typeof createMemoryStore>,
  traceId: string
): Command<CommandType.SYSTEM_TICK> {
  const command: Command<CommandType.SYSTEM_TICK> = {
    id: makeId("command"),
    type: CommandType.SYSTEM_TICK,
    from: "system",
    createdAt: nowISO(),
    payload: {
      kind: CommandType.SYSTEM_TICK,
      tickAt: nowISO(),
      source: "test"
    },
    status: "PENDING",
    traceId
  };
  store.commandQueue.enqueue(command);
  return command;
}

function enqueueDecisionApprove(
  store: ReturnType<typeof createMemoryStore>,
  decisionId: string,
  traceId: string
): Command<CommandType.DECISION_APPROVE> {
  const command: Command<CommandType.DECISION_APPROVE> = {
    id: makeId("command"),
    type: CommandType.DECISION_APPROVE,
    from: "human-agent",
    createdAt: nowISO(),
    payload: {
      kind: CommandType.DECISION_APPROVE,
      decisionId,
      approvedBy: "human-agent",
      note: "approved in test"
    },
    status: "PENDING",
    traceId
  };
  store.commandQueue.enqueue(command);
  return command;
}

async function runUntilIdle(
  engine: RuntimeEngine,
  maxCycles = MAX_CYCLES
): Promise<void> {
  for (let i = 0; i < maxCycles; i += 1) {
    const cycle = await engine.runOnce();
    if (!cycle.processed) {
      return;
    }
  }
  throw new Error(`Engine did not become idle within ${maxCycles} cycles`);
}

describe("StrategistAgent v1", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness();
  });

  it("emits DECISION_PROPOSE on SYSTEM_TICK", async () => {
    const traceId = makeId("trace");
    enqueueSystemTick(harness.store, traceId);

    const firstCycle = await harness.engine.runOnce();
    expect(firstCycle.applied).toBe(true);
    expect(firstCycle.producedCommands).toHaveLength(1);
    expect(firstCycle.producedCommands[0]?.type).toBe(CommandType.DECISION_PROPOSE);
    expect(firstCycle.producedCommands[0]?.from).toBe("strategist-agent");
    expect(firstCycle.producedCommands[0]?.traceId).toBe(traceId);
  });

  it("never emits TASK_EXECUTE", async () => {
    const traceId = makeId("trace");
    enqueueSystemTick(harness.store, traceId);

    const firstCycle = await harness.engine.runOnce();
    const producedTypes = firstCycle.producedCommands.map((command) => command.type);
    expect(producedTypes).not.toContain(CommandType.TASK_EXECUTE);
    expect(producedTypes).toEqual([CommandType.DECISION_PROPOSE]);
  });

  it("persists proposal to memory as PROPOSED", async () => {
    const traceId = makeId("trace");
    enqueueSystemTick(harness.store, traceId);

    await runUntilIdle(harness.engine);

    const decisions = harness.store.snapshot().decisions;
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.status).toBe("PROPOSED");
    expect(decisions[0]?.proposedBy).toBe("strategist-agent");
    expect(decisions[0]?.traceId).toBe(traceId);
  });

  it("requires HumanAgent approval to continue", async () => {
    const traceId = makeId("trace");
    enqueueSystemTick(harness.store, traceId);

    await runUntilIdle(harness.engine);

    const [proposal] = harness.store.snapshot().decisions;
    expect(proposal).toBeDefined();
    expect(proposal?.status).toBe("PROPOSED");
    expect(proposal?.resolvedAt).toBeUndefined();

    enqueueDecisionApprove(harness.store, proposal!.id, traceId);
    await runUntilIdle(harness.engine);

    const approved = harness.store.decisions.getDecision(proposal!.id);
    expect(approved.status).toBe("APPROVED");
  });

  it("GuardAgent does not block valid DECISION_PROPOSE", async () => {
    const traceId = makeId("trace");
    enqueueSystemTick(harness.store, traceId);

    const firstCycle = await harness.engine.runOnce();
    const secondCycle = await harness.engine.runOnce();

    expect(firstCycle.producedCommands[0]?.type).toBe(CommandType.DECISION_PROPOSE);
    expect(secondCycle.sourceCommand?.type).toBe(CommandType.DECISION_PROPOSE);
    expect(secondCycle.applied).toBe(true);
    expect(secondCycle.producedCommands).toHaveLength(0);

    const blockedLogs = harness.logStore
      .listLogsByTrace(traceId)
      .filter((entry) => entry.message === "Command blocked by GuardAgent");
    expect(blockedLogs).toHaveLength(0);
  });
});
