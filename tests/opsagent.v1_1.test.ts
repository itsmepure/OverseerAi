import { beforeEach, describe, expect, it } from "vitest";
import OpsAgent from "../arc/agents/ops.agent.js";
import { createCommandBus } from "../arc/bus/command.bus.js";
import { CommandType, type Command } from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import { createRuntimeEngine, type RuntimeEngine } from "../arc/runtime/engine.js";

const FIXED_TIME = "2026-02-07T00:00:00.000Z";

type Harness = {
  store: ReturnType<typeof createMemoryStore>;
  logs: ReturnType<typeof createLogStore>;
  engine: RuntimeEngine;
};

function createHarness(): Harness {
  const store = createMemoryStore({
    now: () => FIXED_TIME
  });
  const logs = createLogStore({ maxEntries: 1000 });
  const logger = createLogger(logs, { now: () => FIXED_TIME });
  const bus = createCommandBus();
  bus.registerAgent(new OpsAgent(store));

  const engine = createRuntimeEngine(store, bus, logger, {
    now: () => new Date(FIXED_TIME)
  });

  return { store, logs, engine };
}

function enqueueExecute(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    commandId: string;
    taskId: string;
    traceId: string;
    input?: Record<string, unknown>;
  }
): void {
  const command: Command<CommandType.TASK_EXECUTE> = {
    id: params.commandId,
    type: CommandType.TASK_EXECUTE,
    from: "ops-agent",
    createdAt: FIXED_TIME,
    payload: {
      kind: CommandType.TASK_EXECUTE,
      taskId: params.taskId,
      executor: "ops-agent",
      input: params.input
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
}

async function runUntilIdle(engine: RuntimeEngine, maxCycles = 20): Promise<void> {
  for (let i = 0; i < maxCycles; i += 1) {
    const result = await engine.runOnce();
    if (!result.processed) {
      return;
    }
  }
  throw new Error(`Engine did not become idle within ${maxCycles} cycles`);
}

describe("OpsAgent v1.1 hardening", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness();
  });

  it("failure -> retry", async () => {
    const task = harness.store.tasks.createTask({
      title: "Retry once then succeed",
      createdBy: "system",
      assignedTo: "ops-agent"
    });

    enqueueExecute(harness.store, {
      commandId: "cmd-exec-fail-then-retry",
      taskId: task.id,
      traceId: "trace-retry-once",
      input: {
        failUntilRetryCount: 1
      }
    });

    const cycle1 = await harness.engine.runOnce();
    expect(cycle1.producedCommands).toHaveLength(1);
    expect(cycle1.producedCommands[0]?.type).toBe(CommandType.TASK_EXECUTE);

    const failedTask = harness.store.tasks.getTask(task.id);
    expect(failedTask.status).toBe("FAILED");
    expect(failedTask.retryCount).toBe(1);
    expect(failedTask.lastError).toBeDefined();

    const cycle2 = await harness.engine.runOnce();
    expect(cycle2.producedCommands).toHaveLength(1);
    expect(cycle2.producedCommands[0]?.type).toBe(CommandType.REPORT_SUBMIT);

    const doneTask = harness.store.tasks.getTask(task.id);
    expect(doneTask.status).toBe("DONE");
    expect(doneTask.retryCount).toBe(1);

    await runUntilIdle(harness.engine);

    const traceLogs = harness.logs.listLogsByTrace("trace-retry-once");
    expect(
      traceLogs.some((entry) => entry.message === "Task execution attempt by OpsAgent")
    ).toBe(true);
    expect(
      traceLogs.some((entry) => entry.message === "Task execution failed by OpsAgent")
    ).toBe(true);
    expect(
      traceLogs.some((entry) => entry.message === "Task retry scheduled by OpsAgent")
    ).toBe(true);
  });

  it("retry limit respected and permanent failure reported", async () => {
    const task = harness.store.tasks.createTask({
      title: "Always fails",
      createdBy: "system",
      assignedTo: "ops-agent",
      maxRetries: 2
    });

    enqueueExecute(harness.store, {
      commandId: "cmd-exec-always-fail",
      taskId: task.id,
      traceId: "trace-permanent-failure",
      input: {
        forceFail: true
      }
    });

    const cycle1 = await harness.engine.runOnce();
    expect(cycle1.producedCommands).toHaveLength(1);
    expect(cycle1.producedCommands[0]?.type).toBe(CommandType.TASK_EXECUTE);

    const cycle2 = await harness.engine.runOnce();
    expect(cycle2.producedCommands).toHaveLength(1);
    expect(cycle2.producedCommands[0]?.type).toBe(CommandType.REPORT_SUBMIT);

    const failedTask = harness.store.tasks.getTask(task.id);
    expect(failedTask.status).toBe("FAILED");
    expect(failedTask.retryCount).toBe(2);
    expect(failedTask.maxRetries).toBe(2);
    expect(failedTask.lastError).toBe("Forced task execution failure");

    await runUntilIdle(harness.engine);

    expect(harness.store.commandQueue.peekAll()).toHaveLength(0);
    const traceLogs = harness.logs.listLogsByTrace("trace-permanent-failure");
    expect(
      traceLogs.some((entry) => entry.message === "Task permanently failed by OpsAgent")
    ).toBe(true);
    expect(
      traceLogs.some(
        (entry) =>
          entry.message === "Report submitted by OpsAgent" &&
          typeof entry.metadata.summary === "string" &&
          String(entry.metadata.summary).includes("Task failed after 2 attempt(s)")
      )
    ).toBe(true);
  });

  it("idempotent re-execution on DONE task emits nothing", async () => {
    const task = harness.store.tasks.createTask({
      title: "Already done task",
      createdBy: "system",
      assignedTo: "ops-agent",
      status: "DONE"
    });

    enqueueExecute(harness.store, {
      commandId: "cmd-exec-replay-done",
      taskId: task.id,
      traceId: "trace-idempotent-done"
    });

    const cycle = await harness.engine.runOnce();
    expect(cycle.processed).toBe(true);
    expect(cycle.producedCommands).toHaveLength(0);

    const persisted = harness.store.tasks.getTask(task.id);
    expect(persisted.status).toBe("DONE");
    expect(persisted.retryCount).toBe(0);
    expect(harness.store.commandQueue.peekAll()).toHaveLength(0);
  });

  it("DONE task never re-runs execution attempt", async () => {
    const task = harness.store.tasks.createTask({
      title: "Run once then replay",
      createdBy: "system",
      assignedTo: "ops-agent"
    });

    enqueueExecute(harness.store, {
      commandId: "cmd-exec-first",
      taskId: task.id,
      traceId: "trace-done-skip"
    });

    await harness.engine.runOnce();
    await harness.engine.runOnce();

    enqueueExecute(harness.store, {
      commandId: "cmd-exec-second",
      taskId: task.id,
      traceId: "trace-done-skip"
    });

    const replayCycle = await harness.engine.runOnce();
    expect(replayCycle.producedCommands).toHaveLength(0);

    const traceLogs = harness.logs.listLogsByTrace("trace-done-skip");
    const attemptCount = traceLogs.filter(
      (entry) => entry.message === "Task execution attempt by OpsAgent"
    ).length;
    const skippedCount = traceLogs.filter(
      (entry) => entry.message === "Task execution skipped by OpsAgent"
    ).length;

    expect(attemptCount).toBe(1);
    expect(skippedCount).toBe(1);
    expect(harness.store.tasks.getTask(task.id).status).toBe("DONE");
  });
});
