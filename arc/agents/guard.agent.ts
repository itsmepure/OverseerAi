import { AgentRole, type Agent, type AgentContext } from "../core/agent.js";
import { CommandType, type Command } from "../core/command.js";
import type { MemoryStore } from "../memory/types.js";

export class GuardAgent implements Agent {
  static readonly ID = "guard-agent";
  static readonly ROLE = AgentRole.GUARD;
  static readonly GOAL = "Enforce system safety and policy rules";
  static readonly PERMISSIONS = {
    allowedCommandTypes: [CommandType.COMMAND_BLOCK],
    forbiddenCommandTypes: []
  } as const;

  readonly id = GuardAgent.ID;
  readonly role = GuardAgent.ROLE;
  readonly goal = GuardAgent.GOAL;
  readonly permissions = {
    allowedCommandTypes: [...GuardAgent.PERMISSIONS.allowedCommandTypes],
    forbiddenCommandTypes: [...GuardAgent.PERMISSIONS.forbiddenCommandTypes]
  };

  constructor(private readonly store: MemoryStore) {}

  async handle(command: Command, ctx: AgentContext): Promise<Command[]> {
    if (command.type === CommandType.COMMAND_BLOCK) {
      ctx.logger.warn("GuardAgent processed block event", {
        agentId: this.id,
        traceId: command.traceId,
        commandId: command.id,
        type: command.type,
        originalCommandId: command.payload.originalCommandId,
        blockedCommandId: command.payload.blockedCommandId,
        reason: command.payload.reason
      });
      return [];
    }

    let reason: string | undefined;
    try {
      reason = this.getBlockReason(command);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      reason = `guard validation error: ${message}`;
    }
    if (!reason) {
      return [];
    }

    command.status = "BLOCKED";
    ctx.logger.warn("Command blocked by GuardAgent", {
      agentId: this.id,
      traceId: command.traceId,
      commandId: command.id,
      type: command.type,
      reason
    });

    const blockCommand: Command<CommandType.COMMAND_BLOCK> = {
      id: `command:block:${command.id}`,
      type: CommandType.COMMAND_BLOCK,
      from: this.id,
      createdAt: ctx.clock.now().toISOString(),
      payload: {
        kind: CommandType.COMMAND_BLOCK,
        originalCommandId: command.id,
        blockedCommandId: command.id,
        blockedBy: this.id,
        reason
      },
      status: "PENDING",
      traceId: command.traceId
    };

    return [blockCommand];
  }

  private getBlockReason(command: Command): string | undefined {
    if (
      command.from === "ops-agent" &&
      (command.type === CommandType.DECISION_APPROVE ||
        command.type === CommandType.DECISION_REJECT)
    ) {
      return `ops-agent cannot issue ${command.type}`;
    }

    if (command.type !== CommandType.TASK_EXECUTE) {
      return undefined;
    }

    const task = this.store.tasks.getTask(command.payload.taskId);
    if (task.retryCount >= task.maxRetries) {
      return `task '${task.id}' retry limit reached (${task.retryCount}/${task.maxRetries})`;
    }
    if (task.status === "DONE" || task.status === "FAILED") {
      return `task '${task.id}' cannot execute from status '${task.status}'`;
    }

    return undefined;
  }
}

export default GuardAgent;
