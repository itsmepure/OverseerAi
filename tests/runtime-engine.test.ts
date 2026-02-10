import { describe, expect, it } from "vitest";
import {
  CommandType,
  nowISO,
  type AgentContext,
  type Command
} from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import { createRuntimeEngine } from "../arc/runtime/engine.js";

function createContextlessBus(producedCommands: Command[] = []) {
  return {
    async dispatch(
      _command: Command,
      _ctx: AgentContext
    ): Promise<{ applied: boolean; producedCommands: Command[] }> {
      return {
        applied: true,
        producedCommands
      };
    }
  };
}

function makeTaskCreateCommand(traceId = "trace-root"): Command<CommandType.TASK_CREATE> {
  return {
    id: "cmd-task-create",
    type: CommandType.TASK_CREATE,
    from: "human",
    createdAt: nowISO(),
    payload: {
      kind: CommandType.TASK_CREATE,
      title: "Create task",
      createdBy: "human"
    },
    status: "PENDING",
    traceId
  };
}

describe("runtime engine", () => {
  it("runOnce dequeues, dispatches, and enqueues produced commands with propagated traceId", async () => {
    const store = createMemoryStore();
    const logStore = createLogStore();
    const logger = createLogger(logStore);

    const produced: Command<CommandType.REPORT_SUBMIT> = {
      id: "cmd-report",
      type: CommandType.REPORT_SUBMIT,
      from: "ops-agent",
      createdAt: nowISO(),
      payload: {
        kind: CommandType.REPORT_SUBMIT,
        reportId: "report-1",
        submittedBy: "ops-agent",
        summary: "task created"
      },
      status: "PENDING"
    };

    store.commandQueue.enqueue(makeTaskCreateCommand("trace-123"));

    const engine = createRuntimeEngine(
      store,
      createContextlessBus([produced]),
      logger
    );

    const result = await engine.runOnce();

    expect(result.processed).toBe(true);
    expect(result.producedCommands).toHaveLength(1);
    expect(result.producedCommands[0]?.traceId).toBe("trace-123");

    const queued = store.commandQueue.peekAll();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.id).toBe("cmd-report");
    expect(queued[0]?.traceId).toBe("trace-123");
  });

  it("runForever stops after maxCycles", async () => {
    const store = createMemoryStore();
    const logStore = createLogStore();
    const logger = createLogger(logStore);

    store.commandQueue.enqueue(makeTaskCreateCommand("trace-1"));
    store.commandQueue.enqueue({
      id: "cmd-task-create-2",
      type: CommandType.TASK_CREATE,
      from: "human",
      createdAt: nowISO(),
      payload: {
        kind: CommandType.TASK_CREATE,
        title: "Create task 2",
        createdBy: "human"
      },
      status: "PENDING",
      traceId: "trace-2"
    });

    const engine = createRuntimeEngine(store, createContextlessBus([]), logger);
    const loop = engine.runForever({
      intervalMs: 5,
      maxCycles: 3,
      runImmediately: true
    });

    await loop.done;

    expect(loop.isRunning()).toBe(false);
    expect(store.commandQueue.peekAll()).toHaveLength(0);
  });
});
