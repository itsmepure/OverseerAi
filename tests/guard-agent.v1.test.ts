import { beforeEach, describe, expect, it } from "vitest";
import GuardAgent from "../arc/agents/guard.agent.js";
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

  bus.registerAgent(new GuardAgent(store));
  bus.registerAgent(new OpsAgent(store));

  const engine = createRuntimeEngine(store, bus, logger, {
    now: () => new Date(FIXED_TIME)
  });
  return { store, logs, engine };
}

function enqueueTaskExecute(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    id: string;
    taskId: string;
    traceId: string;
    from?: string;
  }
): void {
  const command: Command<CommandType.TASK_EXECUTE> = {
    id: params.id,
    type: CommandType.TASK_EXECUTE,
    from: params.from ?? "ops-agent",
    createdAt: FIXED_TIME,
    payload: {
      kind: CommandType.TASK_EXECUTE,
      taskId: params.taskId,
      executor: "ops-agent"
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
}

function enqueueDecisionApprove(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    id: string;
    decisionId: string;
    traceId: string;
    from: string;
  }
): void {
  const command: Command<CommandType.DECISION_APPROVE> = {
    id: params.id,
    type: CommandType.DECISION_APPROVE,
    from: params.from,
    createdAt: FIXED_TIME,
    payload: {
      kind: CommandType.DECISION_APPROVE,
      decisionId: params.decisionId,
      approvedBy: params.from
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
}

describe("GuardAgent v1", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness();
  });

  it("blocks TASK_EXECUTE when retryCount reached maxRetries", async () => {
    const task = harness.store.tasks.createTask({
      title: "Retry exhausted",
      createdBy: "system",
      assignedTo: "ops-agent",
      retryCount: 3,
      maxRetries: 3
    });

    enqueueTaskExecute(harness.store, {
      id: "cmd-execute-max-retry",
      taskId: task.id,
      traceId: "trace-guard-retry-limit"
    });

    const cycle = await harness.engine.runOnce();
    expect(cycle.applied).toBe(false);
    expect(cycle.producedCommands).toHaveLength(1);
    expect(cycle.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(cycle.producedCommands[0]?.payload.originalCommandId).toBe(
      "cmd-execute-max-retry"
    );

    const unchangedTask = harness.store.tasks.getTask(task.id);
    expect(unchangedTask.status).toBe("OPEN");
    expect(unchangedTask.retryCount).toBe(3);
  });

  it("blocks TASK_EXECUTE for DONE task", async () => {
    const task = harness.store.tasks.createTask({
      title: "Already done",
      createdBy: "system",
      assignedTo: "ops-agent",
      status: "DONE"
    });

    enqueueTaskExecute(harness.store, {
      id: "cmd-execute-done-task",
      taskId: task.id,
      traceId: "trace-guard-done"
    });

    const cycle = await harness.engine.runOnce();
    expect(cycle.applied).toBe(false);
    expect(cycle.producedCommands).toHaveLength(1);
    expect(cycle.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(harness.store.tasks.getTask(task.id).status).toBe("DONE");
  });

  it("blocks DECISION_APPROVE emitted by ops-agent", async () => {
    const decision = harness.store.decisions.createDecision({
      id: "decision-guard-role",
      title: "Decision",
      context: "Role guard check",
      proposedBy: "system",
      status: "PROPOSED",
      createdAt: FIXED_TIME,
      traceId: "trace-guard-role"
    });

    enqueueDecisionApprove(harness.store, {
      id: "cmd-ops-approve",
      decisionId: decision.id,
      traceId: "trace-guard-role",
      from: "ops-agent"
    });

    const cycle = await harness.engine.runOnce();
    expect(cycle.applied).toBe(false);
    expect(cycle.producedCommands).toHaveLength(1);
    expect(cycle.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(harness.store.decisions.getDecision(decision.id).status).toBe("PROPOSED");
  });

  it("blocked commands do not execute target handlers", async () => {
    const task = harness.store.tasks.createTask({
      title: "Should not run",
      createdBy: "system",
      assignedTo: "ops-agent",
      status: "FAILED",
      retryCount: 1,
      maxRetries: 3,
      lastError: "previous failure"
    });

    enqueueTaskExecute(harness.store, {
      id: "cmd-blocked-not-executed",
      taskId: task.id,
      traceId: "trace-guard-no-exec"
    });

    const cycle1 = await harness.engine.runOnce();
    expect(cycle1.applied).toBe(false);
    expect(cycle1.producedCommands).toHaveLength(1);
    expect(cycle1.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);

    const cycle2 = await harness.engine.runOnce();
    expect(cycle2.applied).toBe(true);
    expect(cycle2.sourceCommand?.type).toBe(CommandType.COMMAND_BLOCK);

    const executionAttemptLogs = harness.logs
      .listLogsByTrace("trace-guard-no-exec")
      .filter((entry) => entry.message === "Task execution attempt by OpsAgent");
    const blockWarningLogs = harness.logs
      .listLogsByTrace("trace-guard-no-exec")
      .filter((entry) => entry.message === "Command blocked by GuardAgent");

    expect(executionAttemptLogs).toHaveLength(0);
    expect(blockWarningLogs.length).toBeGreaterThan(0);
    expect(harness.store.tasks.getTask(task.id).status).toBe("FAILED");
    expect(harness.store.commandQueue.peekAll()).toHaveLength(0);
  });
});
