import type { Command } from "../core/command.js";
import type { Decision } from "../core/decision.js";
import type { Task, TaskStatus } from "../core/task.js";

export type IdFactory = (prefix: string) => string;
export type NowFactory = () => string;

export interface MemoryStoreOptions {
  idFactory?: IdFactory;
  now?: NowFactory;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  createdBy: string;
  assignedTo?: string;
  status?: TaskStatus;
  retryCount?: number;
  maxRetries?: number;
  lastError?: string;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  status?: TaskStatus;
  assignedTo?: string;
  retryCount?: number;
  maxRetries?: number;
  lastError?: string;
}

export interface CreateDecisionInput {
  id?: string;
  title: string;
  context: string;
  proposedBy: string;
  status?: "PROPOSED";
  createdAt?: string;
  traceId?: string;
}

export type DecisionResolution = "approve" | "reject";

export interface CommandQueueStore {
  enqueue(command: Command): void;
  dequeue(): Command | undefined;
  peekAll(): Command[];
  getById(commandId: string): Command;
}

export interface TaskStore {
  createTask(input: CreateTaskInput): Task;
  updateTask(taskId: string, updates: UpdateTaskInput): Task;
  listTasks(): Task[];
  getTask(taskId: string): Task;
}

export interface DecisionStore {
  createDecision(input: CreateDecisionInput): Decision;
  resolveDecision(
    decisionId: string,
    resolution: DecisionResolution,
    resolutionNote?: string
  ): Decision;
  listPendingDecisions(): Decision[];
  getDecision(decisionId: string): Decision;
}

export interface MemoryStore {
  commandQueue: CommandQueueStore;
  tasks: TaskStore;
  decisions: DecisionStore;
  snapshot(): {
    commandQueue: Command[];
    tasks: Task[];
    decisions: Decision[];
  };
}
