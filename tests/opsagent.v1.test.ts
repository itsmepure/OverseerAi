import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OpsAgent from "../arc/agents/ops.agent.js";
import { createCommandBus } from "../arc/bus/command.bus.js";
import {
  AgentRole,
  CommandType,
  makeId,
  nowISO,
  type Agent,
  type Command
} from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger, type Logger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import { createRuntimeEngine, type RuntimeEngine } from "../arc/runtime/engine.js";

const MAX_ENGINE_CYCLES = 12;

type Harness = {
  engine: RuntimeEngine;
  logger: Logger;
  logStore: ReturnType<typeof createLogStore>;
  store: ReturnType<typeof createMemoryStore>;
};

function createHarness(extraAgents: Agent[] = []): Harness {
  const store = createMemoryStore();
  const logStore = createLogStore({ maxEntries: 500 });
  const logger = createLogger(logStore);
  const bus = createCommandBus();

  bus.registerAgent(new OpsAgent(store));
  for (const agent of extraAgents) {
    bus.registerAgent(agent);
  }

  const engine = createRuntimeEngine(store, bus, logger);
  return { engine, logger, logStore, store };
}

async function runUntilIdle(
  engine: RuntimeEngine,
  maxCycles = MAX_ENGINE_CYCLES
): Promise<number> {
  for (let i = 0; i < maxCycles; i += 1) {
    const result = await engine.runOnce();
    if (!result.processed) {
      return i + 1;
    }
  }
  throw new Error(`Engine did not become idle within ${maxCycles} cycles`);
}

function enqueueTaskCreate(
  store: ReturnType<typeof createMemoryStore>,
  params: { title: string; from: string; traceId: string }
): Command<CommandType.TASK_CREATE> {
  const command: Command<CommandType.TASK_CREATE> = {
    id: makeId("command"),
    type: CommandType.TASK_CREATE,
    from: params.from,
    createdAt: nowISO(),
    payload: {
      kind: CommandType.TASK_CREATE,
      title: params.title,
      createdBy: params.from
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
  return command;
}

describe("OpsAgent v1", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("A. Happy Path", async () => {
    enqueueTaskCreate(harness.store, {
      title: "Initial ARC Ops Task",
      from: "system",
      traceId: "trace-happy-path"
    });

    await runUntilIdle(harness.engine);

    const tasks = harness.store.tasks.listTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.status).toBe("DONE");
    expect(tasks[0]?.assignedTo).toBe("ops-agent");

    const logTypes = harness.logStore
      .listLogs()
      .map((entry) => entry.metadata.type)
      .filter((value): value is string => typeof value === "string");

    expect(logTypes).toContain(CommandType.TASK_CREATE);
    expect(logTypes).toContain(CommandType.TASK_EXECUTE);
    expect(logTypes).toContain(CommandType.REPORT_SUBMIT);
  });

  it("B. Permission Enforcement", async () => {
    const deniedHumanAgent: Agent = {
      id: "human-denied",
      role: AgentRole.HUMAN,
      goal: "Denied human",
      permissions: {
        allowedCommandTypes: [],
        forbiddenCommandTypes: []
      },
      async handle(): Promise<Command[]> {
        return [];
      }
    };

    harness = createHarness([deniedHumanAgent]);

    const forbiddenCommand: Command<CommandType.DECISION_APPROVE> = {
      id: makeId("command"),
      type: CommandType.DECISION_APPROVE,
      from: "ops-agent",
      createdAt: nowISO(),
      payload: {
        kind: CommandType.DECISION_APPROVE,
        decisionId: makeId("decision"),
        approvedBy: "ops-agent"
      },
      status: "PENDING",
      traceId: "trace-permission"
    };
    harness.store.commandQueue.enqueue(forbiddenCommand);

    vi.useFakeTimers();
    const loop = harness.engine.runForever({
      intervalMs: 1,
      runImmediately: true,
      maxCycles: 5,
      stopOnError: true
    });
    await vi.runAllTimersAsync();
    await loop.done;

    const logs = harness.logStore.listLogs();
    const permissionError = logs.find(
      (entry) =>
        entry.message === "Runtime engine cycle failed" &&
        typeof entry.metadata.error === "string" &&
        entry.metadata.error.toLowerCase().includes("permission")
    );

    expect(permissionError).toBeDefined();
    expect(harness.store.tasks.listTasks()).toHaveLength(0);
    expect(harness.store.commandQueue.peekAll()).toHaveLength(0);
  });

  it("C. Engine Termination", async () => {
    vi.useFakeTimers();
    const loop = harness.engine.runForever({
      intervalMs: 1,
      runImmediately: true,
      stopWhenQueueEmpty: true,
      maxCycles: 10
    });

    await vi.runAllTimersAsync();
    await loop.done;

    expect(loop.isRunning()).toBe(false);
    expect(
      harness.logStore
        .listLogs()
        .some((entry) => entry.message === "Runtime engine idle: queue empty")
    ).toBe(true);
  });

  it("D. Trace Integrity", async () => {
    const traceId = "trace-integrity";
    enqueueTaskCreate(harness.store, {
      title: "Trace Integrity Task",
      from: "system",
      traceId
    });

    await runUntilIdle(harness.engine);

    const tracedLogs = harness.logStore
      .listLogs()
      .filter((entry) => typeof entry.metadata.traceId === "string");

    expect(tracedLogs.length).toBeGreaterThan(0);
    expect(tracedLogs.every((entry) => entry.metadata.traceId === traceId)).toBe(
      true
    );
  });

  it("E. Idempotency", async () => {
    enqueueTaskCreate(harness.store, {
      title: "Idempotency Task",
      from: "system",
      traceId: "trace-idempotency-1"
    });

    await runUntilIdle(harness.engine);

    const [task] = harness.store.tasks.listTasks();
    expect(task).toBeDefined();
    expect(task?.status).toBe("DONE");
    expect(harness.store.tasks.listTasks()).toHaveLength(1);

    const replayExecute: Command<CommandType.TASK_EXECUTE> = {
      id: makeId("command"),
      type: CommandType.TASK_EXECUTE,
      from: "ops-agent",
      createdAt: nowISO(),
      payload: {
        kind: CommandType.TASK_EXECUTE,
        taskId: task!.id,
        executor: "ops-agent"
      },
      status: "PENDING",
      traceId: "trace-idempotency-2"
    };
    harness.store.commandQueue.enqueue(replayExecute);

    await runUntilIdle(harness.engine);

    const tasks = harness.store.tasks.listTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.status).toBe("DONE");
  });
});
