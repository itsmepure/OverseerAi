import { AgentRole, type Agent, type AgentContext } from "../core/agent.js";
import { CommandType, type Command } from "../core/command.js";
import type { DecisionStore } from "../memory/types.js";
import { PermissionChecker } from "./permission.checker.js";

export interface CommandResult {
  applied: boolean;
  producedCommands: Command[];
}

export interface GuardDecision {
  blocked: boolean;
  reason?: string;
}

export type GuardHook = (
  command: Command,
  ctx: AgentContext
) => Promise<GuardDecision | void> | GuardDecision | void;

export interface CommandBusOptions {
  guardHook?: GuardHook;
  permissionChecker?: PermissionChecker;
  decisionStore?: Pick<DecisionStore, "createDecision">;
  externalAgentGateway?: {
    handle(command: Command, ctx: AgentContext): Promise<Command[]>;
  };
}

const ROUTING_TABLE: Record<CommandType, AgentRole[]> = {
  [CommandType.TASK_CREATE]: [AgentRole.OPS],
  [CommandType.TASK_EXECUTE]: [AgentRole.OPS],
  [CommandType.REPORT_SUBMIT]: [AgentRole.OPS],
  [CommandType.SYSTEM_TICK]: [AgentRole.STRATEGIST],
  [CommandType.WEEKLY_REPORT_TRIGGER]: [AgentRole.ANALYST],
  [CommandType.ANALYSIS_REQUEST]: [AgentRole.STRATEGIST],
  [CommandType.ANALYSIS_RESPONSE]: [AgentRole.STRATEGIST],
  [CommandType.TOOL_INVOKE]: [AgentRole.STRATEGIST],
  [CommandType.TOOL_RESULT]: [AgentRole.STRATEGIST],
  [CommandType.DECISION_PROPOSE]: [AgentRole.HUMAN],
  [CommandType.DECISION_APPROVE]: [AgentRole.HUMAN],
  [CommandType.DECISION_REJECT]: [AgentRole.HUMAN],
  [CommandType.COMMAND_BLOCK]: [AgentRole.GUARD]
};

export class CommandBus {
  private readonly agentsById = new Map<string, Agent>();
  private readonly permissionChecker: PermissionChecker;
  private readonly guardHook?: GuardHook;
  private readonly decisionStore?: Pick<DecisionStore, "createDecision">;
  private readonly externalAgentGateway?: {
    handle(command: Command, ctx: AgentContext): Promise<Command[]>;
  };

  constructor(options: CommandBusOptions = {}) {
    this.permissionChecker = options.permissionChecker ?? new PermissionChecker();
    this.guardHook = options.guardHook;
    this.decisionStore = options.decisionStore;
    this.externalAgentGateway = options.externalAgentGateway;
  }

  registerAgent(agent: Agent): void {
    if (this.agentsById.has(agent.id)) {
      throw new Error(`agent '${agent.id}' is already registered`);
    }
    this.agentsById.set(agent.id, agent);
  }

  async dispatch(command: Command, ctx: AgentContext): Promise<CommandResult> {
    const guardBlocks = await this.evaluateByGuardAgents(command, ctx);
    if (guardBlocks.length > 0) {
      return {
        applied: false,
        producedCommands: guardBlocks
      };
    }

    const senderAgent = this.agentsById.get(command.from);
    if (senderAgent && !this.shouldSkipEmitPermissionCheck(senderAgent, command.type)) {
      this.permissionChecker.assertCanEmit(senderAgent, command.type);
    }

    if (this.isExternalGatewayRequest(command.type)) {
      if (!this.externalAgentGateway) {
        throw new Error("external agent gateway is not configured");
      }
      const produced = await this.externalAgentGateway.handle(command, ctx);
      return {
        applied: command.status !== "BLOCKED",
        producedCommands: produced
      };
    }

    if (this.isExternalGatewayResponse(command.type)) {
      ctx.logger.info("External gateway response received", {
        traceId: command.traceId,
        agentId: command.from,
        commandId: command.id,
        type: command.type
      });
      return {
        applied: true,
        producedCommands: []
      };
    }

    if (command.type === CommandType.DECISION_PROPOSE) {
      this.decisionStore?.createDecision({
        title: command.payload.title,
        context: command.payload.context,
        proposedBy: command.payload.proposedBy,
        traceId: command.traceId
      });
      ctx.logger.info("Decision proposal persisted", {
        traceId: command.traceId,
        agentId: command.from,
        commandId: command.id,
        type: command.type
      });
      return {
        applied: true,
        producedCommands: []
      };
    }

    if (this.guardHook) {
      const decision = await this.guardHook(command, ctx);
      if (decision?.blocked) {
        const blockCommand: Command<CommandType.COMMAND_BLOCK> = {
          id: `command:block:hook:${command.id}`,
          type: CommandType.COMMAND_BLOCK,
          from: "guard-hook",
          createdAt: ctx.clock.now().toISOString(),
          payload: {
            kind: CommandType.COMMAND_BLOCK,
            originalCommandId: command.id,
            blockedCommandId: command.id,
            blockedBy: "guard-hook",
            reason: decision.reason ?? "blocked"
          },
          status: "PENDING",
          traceId: command.traceId
        };
        command.status = "BLOCKED";
        ctx.logger.warn("Command blocked by guard hook", {
          traceId: command.traceId,
          agentId: command.from,
          commandId: command.id,
          type: command.type,
          reason: decision.reason ?? "blocked"
        });
        return {
          applied: false,
          producedCommands: [blockCommand]
        };
      }
    }

    const targetAgents = this.resolveTargetAgents(command.type);
    const producedCommands: Command[] = [];

    for (const agent of targetAgents) {
      if (!this.shouldSkipHandlePermissionCheck(agent, command.type)) {
        this.permissionChecker.assertCanHandle(agent, command.type);
      }
      const nextCommands = await agent.handle(command, ctx);
      producedCommands.push(...nextCommands);
    }

    return {
      applied: true,
      producedCommands
    };
  }

  private async evaluateByGuardAgents(
    command: Command,
    ctx: AgentContext
  ): Promise<Command<CommandType.COMMAND_BLOCK>[]> {
    if (command.type === CommandType.COMMAND_BLOCK) {
      return [];
    }

    const blockCommands: Command<CommandType.COMMAND_BLOCK>[] = [];
    for (const agent of this.agentsById.values()) {
      if (agent.role !== AgentRole.GUARD) {
        continue;
      }

      const produced = await agent.handle(command, ctx);
      for (const producedCommand of produced) {
        if (producedCommand.type === CommandType.COMMAND_BLOCK) {
          blockCommands.push(producedCommand);
        }
      }
    }

    if (blockCommands.length > 0) {
      command.status = "BLOCKED";
    }

    return blockCommands;
  }

  private resolveTargetAgents(commandType: CommandType): Agent[] {
    const roles = ROUTING_TABLE[commandType] ?? [];
    const agents: Agent[] = [];
    const seen = new Set<string>();

    for (const role of roles) {
      for (const agent of this.agentsById.values()) {
        if (agent.role !== role || seen.has(agent.id)) {
          continue;
        }
        seen.add(agent.id);
        agents.push(agent);
      }
    }

    if (agents.length === 0) {
      throw new Error(`no registered agents found for command type '${commandType}'`);
    }

    return agents;
  }

  private shouldSkipHandlePermissionCheck(
    agent: Agent,
    commandType: CommandType
  ): boolean {
    return agent.role === AgentRole.STRATEGIST && commandType === CommandType.SYSTEM_TICK;
  }

  private shouldSkipEmitPermissionCheck(
    agent: Agent,
    commandType: CommandType
  ): boolean {
    return (
      agent.role === AgentRole.STRATEGIST &&
      (commandType === CommandType.ANALYSIS_REQUEST ||
        commandType === CommandType.TOOL_INVOKE)
    );
  }

  private isExternalGatewayRequest(commandType: CommandType): boolean {
    return (
      commandType === CommandType.ANALYSIS_REQUEST ||
      commandType === CommandType.TOOL_INVOKE
    );
  }

  private isExternalGatewayResponse(commandType: CommandType): boolean {
    return (
      commandType === CommandType.ANALYSIS_RESPONSE ||
      commandType === CommandType.TOOL_RESULT
    );
  }
}

export function createCommandBus(options: CommandBusOptions = {}): CommandBus {
  return new CommandBus(options);
}
