import { makeId, nowISO } from "../core/utils.js";
import type { Command } from "../core/command.js";
import type { Decision } from "../core/decision.js";
import type { Task } from "../core/task.js";
import type {
  CreateDecisionInput,
  CreateTaskInput,
  DecisionResolution,
  MemoryStore,
  MemoryStoreOptions,
  UpdateTaskInput
} from "./types.js";

function clone<T>(value: T): T {
  return structuredClone(value);
}

function requireNonEmpty(value: unknown, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required`);
  }
}

function requireNonNegativeInteger(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative integer`);
  }
}

function getRequired<T>(record: Map<string, T>, id: string, entityName: string): T {
  const value = record.get(id);
  if (!value) {
    throw new Error(`${entityName} '${id}' not found`);
  }
  return value;
}

export function createMemoryStore(options: MemoryStoreOptions = {}): MemoryStore {
  const idFactory = options.idFactory ?? makeId;
  const now = options.now ?? nowISO;

  const commandQueueIds: string[] = [];
  const commandsById = new Map<string, Command>();

  const tasksById = new Map<string, Task>();
  const decisionsById = new Map<string, Decision>();

  const commandQueue = {
    enqueue(command: Command): void {
      requireNonEmpty(command.id, "command.id");
      if (commandsById.has(command.id)) {
        throw new Error(`command '${command.id}' already exists`);
      }
      const stored = clone(command);
      commandsById.set(stored.id, stored);
      commandQueueIds.push(stored.id);
    },
    dequeue(): Command | undefined {
      const id = commandQueueIds.shift();
      if (!id) {
        return undefined;
      }
      const command = commandsById.get(id);
      if (!command) {
        throw new Error(`command '${id}' missing from command map`);
      }
      commandsById.delete(id);
      return clone(command);
    },
    peekAll(): Command[] {
      return commandQueueIds.map((id) => {
        const command = commandsById.get(id);
        if (!command) {
          throw new Error(`command '${id}' missing from command map`);
        }
        return clone(command);
      });
    },
    getById(commandId: string): Command {
      requireNonEmpty(commandId, "commandId");
      return clone(getRequired(commandsById, commandId, "command"));
    }
  };

  const tasks = {
    createTask(input: CreateTaskInput): Task {
      requireNonEmpty(input.title, "task.title");
      requireNonEmpty(input.createdBy, "task.createdBy");
      const retryCount = input.retryCount ?? 0;
      const maxRetries = input.maxRetries ?? 3;
      requireNonNegativeInteger(retryCount, "task.retryCount");
      requireNonNegativeInteger(maxRetries, "task.maxRetries");
      if (retryCount > maxRetries) {
        throw new Error("task.retryCount cannot be greater than task.maxRetries");
      }

      const timestamp = now();
      const task: Task = {
        id: idFactory("task"),
        title: input.title,
        description: input.description,
        status: input.status ?? "OPEN",
        retryCount,
        maxRetries,
        lastError: input.lastError,
        createdAt: timestamp,
        updatedAt: timestamp,
        createdBy: input.createdBy,
        assignedTo: input.assignedTo
      };

      tasksById.set(task.id, clone(task));
      return clone(task);
    },
    updateTask(taskId: string, updates: UpdateTaskInput): Task {
      requireNonEmpty(taskId, "taskId");
      const task = getRequired(tasksById, taskId, "task");
      if (updates.retryCount !== undefined) {
        requireNonNegativeInteger(updates.retryCount, "task.retryCount");
      }
      if (updates.maxRetries !== undefined) {
        requireNonNegativeInteger(updates.maxRetries, "task.maxRetries");
      }

      const nextRetryCount = updates.retryCount ?? task.retryCount;
      const nextMaxRetries = updates.maxRetries ?? task.maxRetries;
      if (nextRetryCount > nextMaxRetries) {
        throw new Error("task.retryCount cannot be greater than task.maxRetries");
      }

      const updatedTask: Task = {
        ...task,
        ...updates,
        updatedAt: now()
      };

      tasksById.set(taskId, clone(updatedTask));
      return clone(updatedTask);
    },
    listTasks(): Task[] {
      return Array.from(tasksById.values(), (task) => clone(task));
    },
    getTask(taskId: string): Task {
      requireNonEmpty(taskId, "taskId");
      return clone(getRequired(tasksById, taskId, "task"));
    }
  };

  const decisions = {
    createDecision(input: CreateDecisionInput): Decision {
      requireNonEmpty(input.title, "decision.title");
      requireNonEmpty(input.context, "decision.context");
      requireNonEmpty(input.proposedBy, "decision.proposedBy");
      if (input.id) {
        requireNonEmpty(input.id, "decision.id");
        if (decisionsById.has(input.id)) {
          throw new Error(`decision '${input.id}' already exists`);
        }
      }
      if (input.status && input.status !== "PROPOSED") {
        throw new Error("decision.status must be 'PROPOSED' when created");
      }
      if (input.createdAt) {
        requireNonEmpty(input.createdAt, "decision.createdAt");
      }

      const decision: Decision = {
        id: input.id ?? idFactory("decision"),
        title: input.title,
        context: input.context,
        proposedBy: input.proposedBy,
        traceId: input.traceId,
        status: input.status ?? "PROPOSED",
        createdAt: input.createdAt ?? now()
      };

      decisionsById.set(decision.id, clone(decision));
      return clone(decision);
    },
    resolveDecision(
      decisionId: string,
      resolution: DecisionResolution,
      resolutionNote?: string
    ): Decision {
      requireNonEmpty(decisionId, "decisionId");
      if (resolution !== "approve" && resolution !== "reject") {
        throw new Error("resolution must be 'approve' or 'reject'");
      }
      const decision = getRequired(decisionsById, decisionId, "decision");

      if (decision.status !== "PROPOSED") {
        throw new Error(`decision '${decisionId}' is already resolved`);
      }

      const status = resolution === "approve" ? "APPROVED" : "REJECTED";
      const updatedDecision: Decision = {
        ...decision,
        status,
        resolvedAt: now(),
        resolutionNote
      };

      decisionsById.set(decisionId, clone(updatedDecision));
      return clone(updatedDecision);
    },
    listPendingDecisions(): Decision[] {
      return Array.from(decisionsById.values())
        .filter((decision) => decision.status === "PROPOSED")
        .map((decision) => clone(decision));
    },
    getDecision(decisionId: string): Decision {
      requireNonEmpty(decisionId, "decisionId");
      return clone(getRequired(decisionsById, decisionId, "decision"));
    }
  };

  return {
    commandQueue,
    tasks,
    decisions,
    snapshot() {
      return {
        commandQueue: commandQueue.peekAll(),
        tasks: tasks.listTasks(),
        decisions: Array.from(decisionsById.values(), (decision) =>
          clone(decision)
        )
      };
    }
  };
}
