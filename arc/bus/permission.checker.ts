import type { Agent } from "../core/agent.js";
import type { CommandType } from "../core/command.js";

export class PermissionChecker {
  canHandle(agent: Agent, commandType: CommandType): boolean {
    if (agent.permissions.forbiddenCommandTypes.includes(commandType)) {
      return false;
    }
    return agent.permissions.allowedCommandTypes.includes(commandType);
  }

  assertCanHandle(agent: Agent, commandType: CommandType): void {
    if (!this.canHandle(agent, commandType)) {
      throw new Error(
        `agent '${agent.id}' does not have permission for command type '${commandType}'`
      );
    }
  }

  assertCanEmit(agent: Agent, commandType: CommandType): void {
    if (!this.canHandle(agent, commandType)) {
      throw new Error(`Permission denied for ${agent.id} on ${commandType}`);
    }
  }
}
