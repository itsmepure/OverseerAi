import { beforeEach, describe, expect, it } from "vitest";
import GuardAgent from "../arc/agents/guard.agent.js";
import HumanAgent from "../arc/agents/human.agent.js";
import OpsAgent from "../arc/agents/ops.agent.js";
import { createCommandBus } from "../arc/bus/command.bus.js";
import { CommandType, makeId, nowISO, type Command } from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import {
  createRuntimeEngine,
  type EngineCycleResult,
  type RuntimeEngine
} from "../arc/runtime/engine.js";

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
  const bus = createCommandBus();

  bus.registerAgent(new GuardAgent(store));
  bus.registerAgent(new OpsAgent(store));
  bus.registerAgent(new HumanAgent(store));

  const engine = createRuntimeEngine(store, bus, logger, {
    now: () => new Date(FIXED_TIME)
  });

  return { store, logStore, engine };
}

async function runUntilIdle(
  engine: RuntimeEngine,
  maxCycles = MAX_CYCLES
): Promise<EngineCycleResult[]> {
  const cycles: EngineCycleResult[] = [];

  for (let i = 0; i < maxCycles; i += 1) {
    const cycle = await engine.runOnce();
    cycles.push(cycle);
    if (!cycle.processed) {
      return cycles;
    }
  }

  throw new Error(`Engine did not become idle within ${maxCycles} cycles`);
}

function enqueueTaskExecute(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    taskId: string;
    traceId: string;
    from?: string;
    commandId?: string;
  }
): Command<CommandType.TASK_EXECUTE> {
  const command: Command<CommandType.TASK_EXECUTE> = {
    id: params.commandId ?? makeId("command"),
    type: CommandType.TASK_EXECUTE,
    from: params.from ?? "ops-agent",
    createdAt: nowISO(),
    payload: {
      kind: CommandType.TASK_EXECUTE,
      taskId: params.taskId,
      executor: "ops-agent"
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
  return command;
}

function enqueueDecisionApprove(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    decisionId: string;
    traceId: string;
    from: string;
    commandId?: string;
  }
): Command<CommandType.DECISION_APPROVE> {
  const command: Command<CommandType.DECISION_APPROVE> = {
    id: params.commandId ?? makeId("command"),
    type: CommandType.DECISION_APPROVE,
    from: params.from,
    createdAt: nowISO(),
    payload: {
      kind: CommandType.DECISION_APPROVE,
      decisionId: params.decisionId,
      approvedBy: params.from
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
  return command;
}

describe("GuardAgent v1", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness();
  });

  it("A) blocks TASK_EXECUTE when retryCount >= maxRetries", async () => {
    const task = harness.store.tasks.createTask({
      title: "Retry exhausted task",
      createdBy: "system",
      assignedTo: "ops-agent",
      status: "FAILED",
      retryCount: 2,
      maxRetries: 2,
      lastError: "Previous failure"
    });
    const traceId = makeId("trace");
    enqueueTaskExecute(harness.store, { taskId: task.id, traceId });

    const cycles = await runUntilIdle(harness.engine);
    const firstCycle = cycles[0];
    expect(firstCycle?.processed).toBe(true);
    expect(firstCycle?.applied).toBe(false);
    expect(firstCycle?.sourceCommand?.status).toBe("BLOCKED");
    expect(firstCycle?.producedCommands).toHaveLength(1);
    expect(firstCycle?.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(
      firstCycle?.producedCommands[0]?.payload.reason.toLowerCase()
    ).toContain("retry limit");

    const unchangedTask = harness.store.tasks.getTask(task.id);
    expect(unchangedTask.status).toBe("FAILED");
    expect(unchangedTask.retryCount).toBe(2);
    expect(unchangedTask.maxRetries).toBe(2);

    const allProducedTypes = cycles.flatMap((cycle) =>
      cycle.producedCommands.map((command) => command.type)
    );
    expect(allProducedTypes).not.toContain(CommandType.REPORT_SUBMIT);
  });

  it("B) blocks TASK_EXECUTE for DONE task", async () => {
    const task = harness.store.tasks.createTask({
      title: "Done task",
      createdBy: "system",
      assignedTo: "ops-agent",
      status: "DONE"
    });
    const traceId = makeId("trace");
    enqueueTaskExecute(harness.store, { taskId: task.id, traceId });

    const cycles = await runUntilIdle(harness.engine);
    const firstCycle = cycles[0];
    expect(firstCycle?.applied).toBe(false);
    expect(firstCycle?.sourceCommand?.status).toBe("BLOCKED");
    expect(firstCycle?.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(firstCycle?.producedCommands[0]?.payload.reason).toContain("DONE");

    const taskAfter = harness.store.tasks.getTask(task.id);
    expect(taskAfter.status).toBe("DONE");
    expect(taskAfter.retryCount).toBe(0);

    const traceLogs = harness.logStore.listLogsByTrace(traceId);
    expect(
      traceLogs.some((entry) => entry.message === "Task execution attempt by OpsAgent")
    ).toBe(false);
  });

  it("C) defense-in-depth blocks DECISION_APPROVE from ops-agent", async () => {
    const traceId = makeId("trace");
    const decision = harness.store.decisions.createDecision({
      id: makeId("decision"),
      title: "Approve rollout",
      context: "Rollout request",
      proposedBy: "system",
      status: "PROPOSED",
      createdAt: FIXED_TIME,
      traceId
    });
    enqueueDecisionApprove(harness.store, {
      decisionId: decision.id,
      traceId,
      from: "ops-agent"
    });

    const cycles = await runUntilIdle(harness.engine);
    const firstCycle = cycles[0];
    expect(firstCycle?.applied).toBe(false);
    expect(firstCycle?.sourceCommand?.status).toBe("BLOCKED");
    expect(firstCycle?.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);

    const decisionAfter = harness.store.decisions.getDecision(decision.id);
    expect(decisionAfter.status).toBe("PROPOSED");

    const traceLogs = harness.logStore.listLogsByTrace(traceId);
    expect(
      traceLogs.some(
        (entry) =>
          entry.level === "WARN" &&
          entry.message === "Command blocked by GuardAgent"
      )
    ).toBe(true);
  });

  it("D) allows valid TASK_EXECUTE", async () => {
    const traceId = makeId("trace");
    const task = harness.store.tasks.createTask({
      title: "Valid executable task",
      createdBy: "system",
      assignedTo: "ops-agent",
      status: "OPEN",
      retryCount: 0,
      maxRetries: 3
    });
    enqueueTaskExecute(harness.store, { taskId: task.id, traceId });

    const cycles = await runUntilIdle(harness.engine);
    const firstCycle = cycles[0];
    expect(firstCycle?.applied).toBe(true);
    expect(firstCycle?.sourceCommand?.status).toBe("PENDING");
    expect(firstCycle?.producedCommands[0]?.type).toBe(CommandType.REPORT_SUBMIT);

    const allProducedTypes = cycles.flatMap((cycle) =>
      cycle.producedCommands.map((command) => command.type)
    );
    expect(allProducedTypes).toContain(CommandType.REPORT_SUBMIT);
    expect(allProducedTypes).not.toContain(CommandType.COMMAND_BLOCK);

    const taskAfter = harness.store.tasks.getTask(task.id);
    expect(taskAfter.status).toBe("DONE");
  });

  it("E) preserves traceId on COMMAND_BLOCK and logs", async () => {
    const traceId = makeId("trace");
    const task = harness.store.tasks.createTask({
      title: "Trace block task",
      createdBy: "system",
      assignedTo: "ops-agent",
      status: "DONE"
    });
    const command = enqueueTaskExecute(harness.store, {
      taskId: task.id,
      traceId
    });

    const cycles = await runUntilIdle(harness.engine);
    const firstCycle = cycles[0];
    const blockCommand = firstCycle?.producedCommands[0];

    expect(firstCycle?.sourceCommand?.id).toBe(command.id);
    expect(firstCycle?.sourceCommand?.status).toBe("BLOCKED");
    expect(blockCommand?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(blockCommand?.traceId).toBe(traceId);
    expect(blockCommand?.payload.originalCommandId).toBe(command.id);

    const traceLogs = harness.logStore.listLogsByTrace(traceId);
    expect(traceLogs.length).toBeGreaterThan(0);
    expect(
      traceLogs.every(
        (entry) => entry.metadata.traceId === undefined || entry.metadata.traceId === traceId
      )
    ).toBe(true);
    expect(
      traceLogs.some((entry) => entry.message === "Command blocked by GuardAgent")
    ).toBe(true);
  });

  it("F) engine stability on empty queue", async () => {
    const cycle = await harness.engine.runOnce();

    expect(cycle.processed).toBe(false);
    expect(cycle.applied).toBe(false);
    expect(cycle.producedCommands).toHaveLength(0);
    expect(
      harness.logStore
        .listLogs()
        .some((entry) => entry.message === "Runtime engine idle: queue empty")
    ).toBe(true);
  });
});
