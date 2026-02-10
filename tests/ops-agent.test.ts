import { describe, expect, it } from "vitest";
import OpsAgent from "../arc/agents/ops.agent.js";
import {
  CommandType,
  nowISO,
  type AgentContext,
  type Command
} from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";

function createContext(): { ctx: AgentContext; logs: ReturnType<typeof createLogStore> } {
  const memory = new Map<string, unknown>();
  const logs = createLogStore();
  return {
    logs,
    ctx: {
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
    logger: createLogger(logs),
    clock: {
      now(): Date {
        return new Date("2026-02-07T00:00:00.000Z");
      }
    }
    }
  };
}

describe("ops agent", () => {
  it("handles TASK_CREATE -> TASK_EXECUTE -> REPORT_SUBMIT flow", async () => {
    const store = createMemoryStore();
    const agent = new OpsAgent(store);
    const { ctx, logs } = createContext();

    const createCommand: Command<CommandType.TASK_CREATE> = {
      id: "cmd-create",
      type: CommandType.TASK_CREATE,
      from: "human",
      createdAt: nowISO(),
      payload: {
        kind: CommandType.TASK_CREATE,
        title: "Ship v1",
        createdBy: "human"
      },
      status: "PENDING",
      traceId: "trace-1"
    };

    const executeCommands = await agent.handle(createCommand, ctx);
    expect(store.tasks.listTasks()).toHaveLength(1);
    expect(executeCommands).toHaveLength(1);
    expect(executeCommands[0]?.type).toBe(CommandType.TASK_EXECUTE);

    const executeCommand = executeCommands[0] as Command<CommandType.TASK_EXECUTE>;
    const reportCommands = await agent.handle(executeCommand, ctx);
    expect(reportCommands).toHaveLength(1);
    expect(reportCommands[0]?.type).toBe(CommandType.REPORT_SUBMIT);

    const task = store.tasks.getTask(executeCommand.payload.taskId);
    expect(task.status).toBe("DONE");

    const reportCommand = reportCommands[0] as Command<CommandType.REPORT_SUBMIT>;
    const nextCommands = await agent.handle(reportCommand, ctx);
    expect(nextCommands).toHaveLength(0);

    expect(ctx.memory.get<unknown[]>("ops.reports")).toBeUndefined();
    expect(
      logs.listLogs().some((entry) => entry.message === "Report submitted by OpsAgent")
    ).toBe(true);
  });
});
