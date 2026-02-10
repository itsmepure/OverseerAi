import type { Command, CommandType } from "./command.js";
import type { Logger } from "../logs/logger.js";

export enum AgentRole {
  OPS = "OPS",
  ANALYST = "ANALYST",
  STRATEGIST = "STRATEGIST",
  GUARD = "GUARD",
  HUMAN = "HUMAN"
}

export interface AgentPermissions {
  allowedCommandTypes: CommandType[];
  forbiddenCommandTypes: CommandType[];
}

export interface MemoryAdapter {
  get<T = unknown>(key: string): Promise<T | undefined> | T | undefined;
  set<T = unknown>(key: string, value: T): Promise<void> | void;
  delete?(key: string): Promise<void> | void;
}

export interface Clock {
  now(): Date;
}

export interface AgentContext {
  memory: MemoryAdapter;
  logger: Logger;
  clock: Clock;
}

export interface Agent {
  id: string;
  role: AgentRole;
  goal: string;
  permissions: AgentPermissions;
  handle(command: Command, ctx: AgentContext): Promise<Command[]>;
}
