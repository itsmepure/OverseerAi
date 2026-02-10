import { describe, expect, it } from "vitest";
import { createCommandBus } from "../arc/bus/command.bus.js";
import { PermissionChecker } from "../arc/bus/permission.checker.js";
import { AgentRole, type Agent, type AgentContext, CommandType, type Command } from "../arc/core/index.js";

function createTestContext(): AgentContext {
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
    logger: {
      info(): void {},
      warn(): void {},
      error(): void {}
    },
    clock: {
      now(): Date {
        return new Date("2026-02-07T00:00:00.000Z");
      }
    }
  };
}

function makeTaskCreateCommand(): Command<CommandType.TASK_CREATE> {
  return {
    id: "cmd-task-create",
    type: CommandType.TASK_CREATE,
    from: "human",
    createdAt: "2026-02-07T00:00:00.000Z",
    payload: {
      kind: CommandType.TASK_CREATE,
      title: "Create task",
      createdBy: "human"
    },
    status: "PENDING",
    traceId: "trace-1"
  };
}

describe("command bus", () => {
  it("routes TASK_CREATE to ops agent", async () => {
    const handledBy: string[] = [];
    const bus = createCommandBus();
    const ctx = createTestContext();

    const opsAgent: Agent = {
      id: "ops-agent",
      role: AgentRole.OPS,
      goal: "ops",
      permissions: {
        allowedCommandTypes: [CommandType.TASK_CREATE],
        forbiddenCommandTypes: []
      },
      async handle(command): Promise<Command[]> {
        handledBy.push(command.type);
        return [];
      }
    };

    bus.registerAgent(opsAgent);
    const result = await bus.dispatch(makeTaskCreateCommand(), ctx);

    expect(result.applied).toBe(true);
    expect(result.producedCommands).toHaveLength(0);
    expect(handledBy).toEqual([CommandType.TASK_CREATE]);
  });

  it("blocks command when guard hook says blocked", async () => {
    let handled = false;
    const bus = createCommandBus({
      guardHook: () => ({ blocked: true, reason: "blocked by policy" })
    });
    const ctx = createTestContext();

    const opsAgent: Agent = {
      id: "ops-agent",
      role: AgentRole.OPS,
      goal: "ops",
      permissions: {
        allowedCommandTypes: [CommandType.TASK_CREATE],
        forbiddenCommandTypes: []
      },
      async handle(): Promise<Command[]> {
        handled = true;
        return [];
      }
    };

    bus.registerAgent(opsAgent);
    const result = await bus.dispatch(makeTaskCreateCommand(), ctx);

    expect(result.applied).toBe(false);
    expect(result.producedCommands).toHaveLength(1);
    expect(result.producedCommands[0]?.type).toBe(CommandType.COMMAND_BLOCK);
    expect(handled).toBe(false);
  });

  it("throws when routed agent has no permission for command type", async () => {
    const bus = createCommandBus();
    const ctx = createTestContext();

    const opsAgent: Agent = {
      id: "ops-agent",
      role: AgentRole.OPS,
      goal: "ops",
      permissions: {
        allowedCommandTypes: [],
        forbiddenCommandTypes: []
      },
      async handle(): Promise<Command[]> {
        return [];
      }
    };

    bus.registerAgent(opsAgent);

    await expect(bus.dispatch(makeTaskCreateCommand(), ctx)).rejects.toThrow(
      "does not have permission"
    );
  });
});

describe("permission checker", () => {
  it("respects allowed and forbidden command types", () => {
    const checker = new PermissionChecker();
    const agent: Agent = {
      id: "guard-agent",
      role: AgentRole.GUARD,
      goal: "guard",
      permissions: {
        allowedCommandTypes: [CommandType.TASK_CREATE, CommandType.COMMAND_BLOCK],
        forbiddenCommandTypes: [CommandType.TASK_CREATE]
      },
      async handle(): Promise<Command[]> {
        return [];
      }
    };

    expect(checker.canHandle(agent, CommandType.COMMAND_BLOCK)).toBe(true);
    expect(checker.canHandle(agent, CommandType.TASK_CREATE)).toBe(false);
  });
});
