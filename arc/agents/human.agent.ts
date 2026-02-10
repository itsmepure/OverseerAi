import { AgentRole, type Agent, type AgentContext } from "../core/agent.js";
import { CommandType, type Command } from "../core/command.js";
import type { MemoryStore } from "../memory/types.js";

export class HumanAgent implements Agent {
  static readonly ID = "human-agent";
  static readonly ROLE = AgentRole.HUMAN;
  static readonly GOAL = "Approve or reject decisions via human input";
  static readonly PERMISSIONS = {
    allowedCommandTypes: [
      CommandType.DECISION_APPROVE,
      CommandType.DECISION_REJECT
    ],
    forbiddenCommandTypes: [
      CommandType.TASK_CREATE,
      CommandType.TASK_EXECUTE,
      CommandType.REPORT_SUBMIT,
      CommandType.COMMAND_BLOCK
    ]
  } as const;

  readonly id = HumanAgent.ID;
  readonly role = HumanAgent.ROLE;
  readonly goal = HumanAgent.GOAL;
  readonly permissions = {
    allowedCommandTypes: [...HumanAgent.PERMISSIONS.allowedCommandTypes],
    forbiddenCommandTypes: [...HumanAgent.PERMISSIONS.forbiddenCommandTypes]
  };

  constructor(private readonly store: MemoryStore) {}

  async handle(command: Command, ctx: AgentContext): Promise<Command[]> {
    if (
      command.type !== CommandType.DECISION_APPROVE &&
      command.type !== CommandType.DECISION_REJECT
    ) {
      ctx.logger.warn("HumanAgent ignored unsupported command", {
        agentId: this.id,
        traceId: command.traceId,
        commandId: command.id,
        type: command.type
      });
      return [];
    }

    try {
      const decision = this.store.decisions.getDecision(command.payload.decisionId);
      const traceId = command.traceId ?? decision.traceId;

      if (decision.status !== "PROPOSED") {
        ctx.logger.warn("Decision already resolved; action ignored", {
          agentId: this.id,
          traceId,
          commandId: command.id,
          type: command.type,
          decisionId: decision.id
        });
        return [];
      }

      if (command.type === CommandType.DECISION_APPROVE) {
        this.store.decisions.resolveDecision(
          decision.id,
          "approve",
          command.payload.note ?? `Approved by ${this.id}`
        );
        ctx.logger.info("Decision approved by HumanAgent", {
          agentId: this.id,
          traceId,
          commandId: command.id,
          type: command.type,
          decisionId: decision.id
        });
        return [];
      }

      this.store.decisions.resolveDecision(
        decision.id,
        "reject",
        command.payload.reason
      );
      ctx.logger.info("Decision rejected by HumanAgent", {
        agentId: this.id,
        traceId,
        commandId: command.id,
        type: command.type,
        decisionId: decision.id
      });
      return [];
    } catch (error: unknown) {
      ctx.logger.error("HumanAgent failed to process decision command", {
        agentId: this.id,
        traceId: command.traceId,
        commandId: command.id,
        type: command.type,
        error: error instanceof Error ? error.message : String(error)
      });
      return [];
    }
  }
}

export default HumanAgent;
