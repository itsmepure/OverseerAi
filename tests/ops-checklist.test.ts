import { describe, expect, it } from "vitest";
import { OpsAgent } from "../arc/agents/ops.agent.js";
import { createCommandBus } from "../arc/bus/command.bus.js";
import { CommandType, nowISO, type AgentContext, type Command } from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import { createRuntimeEngine } from "../arc/runtime/engine.js";

function createCtx(logger: ReturnType<typeof createLogger>): AgentContext {
  const memory = new Map<string, unknown>();
  return {
    memory: {
      get<T>(key: string): T | undefined {
        return memory.get(key) as T | undefined;
      },
      set<T>(key: string, value: T): void {
        memory.set(key, value);
      },
      delete(key: string): void {
        memory.delete(key);
      }
    },
    logger,
    clock: {
      now(): Date {
        return new Date("2026-02-07T00:00:00.000Z");
      }
    }
  };
}

describe("ops checklist", () => {
  it("passes full required checklist", async () => {
    const store = createMemoryStore();
    const logStore = createLogStore();
    const logger = createLogger(logStore);
    const bus = createCommandBus();
    const opsAgent = new OpsAgent(store);
    bus.registerAgent(opsAgent);

    const engine = createRuntimeEngine(store, bus, logger);

    const traceId = "trace-checklist";
    const initialCommand: Command<CommandType.TASK_CREATE> = {
      id: "cmd-task-create",
      type: CommandType.TASK_CREATE,
      from: "system",
      createdAt: nowISO(),
      payload: {
        kind: CommandType.TASK_CREATE,
        title: "Initial ARC Ops Task",
        createdBy: "system"
      },
      status: "PENDING",
      traceId
    };

    store.commandQueue.enqueue(initialCommand);

    const cycle1 = await engine.runOnce();
    const executeCommand = cycle1.producedCommands[0];
    expect(executeCommand?.type).toBe(CommandType.TASK_EXECUTE); // TASK_CREATE memicu TASK_EXECUTE

    const cycle2 = await engine.runOnce();
    const reportCommand = cycle2.producedCommands[0];
    expect(reportCommand?.type).toBe(CommandType.REPORT_SUBMIT); // REPORT_SUBMIT muncul

    const taskId =
      cycle2.sourceCommand?.type === CommandType.TASK_EXECUTE
        ? cycle2.sourceCommand.payload.taskId
        : "";
    expect(store.tasks.getTask(taskId).status).toBe("DONE"); // TASK_EXECUTE ubah status -> DONE

    const cycle3 = await engine.runOnce();
    expect(cycle3.sourceCommand?.type).toBe(CommandType.REPORT_SUBMIT);
    expect(cycle3.producedCommands).toHaveLength(0);
    expect(
      logStore.listLogs().some((entry) => entry.message === "Report submitted by OpsAgent")
    ).toBe(true);

    // traceId konsisten
    expect(cycle1.sourceCommand?.traceId).toBe(traceId);
    expect(cycle1.producedCommands[0]?.traceId).toBe(traceId);
    expect(cycle2.sourceCommand?.traceId).toBe(traceId);
    expect(cycle2.producedCommands[0]?.traceId).toBe(traceId);
    expect(cycle3.sourceCommand?.traceId).toBe(traceId);

    // Forbidden command ditolak
    const forbiddenCommand: Command<CommandType.DECISION_APPROVE> = {
      id: "cmd-forbidden",
      type: CommandType.DECISION_APPROVE,
      from: "system",
      createdAt: nowISO(),
      payload: {
        kind: CommandType.DECISION_APPROVE,
        decisionId: "decision-1",
        approvedBy: "system"
      },
      status: "PENDING",
      traceId: "trace-forbidden"
    };
    await expect(bus.dispatch(forbiddenCommand, createCtx(logger))).rejects.toThrow();

    // Queue kosong -> engine stop + tidak infinite loop
    const loop = engine.runForever({
      intervalMs: 5,
      runImmediately: true,
      stopWhenQueueEmpty: true
    });
    await new Promise<void>((resolve, reject) => {
      const timeoutRef = setTimeout(
        () => reject(new Error("engine did not stop on empty queue")),
        1000
      );
      loop.done.then(
        () => {
          clearTimeout(timeoutRef);
          resolve();
        },
        (error) => {
          clearTimeout(timeoutRef);
          reject(error);
        }
      );
    });
    expect(loop.isRunning()).toBe(false);
    expect(store.commandQueue.peekAll()).toHaveLength(0);
  });
});
