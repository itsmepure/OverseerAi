import { AgentRole, type Agent, type AgentContext } from "../core/agent.js";
import { CommandType, type Command } from "../core/command.js";
import type { Task } from "../core/task.js";
import type { MemoryStore } from "../memory/types.js";

export class OpsAgent implements Agent {
  static readonly ID = "ops-agent";
  static readonly ROLE = AgentRole.OPS;
  static readonly GOAL = "Execute operational tasks reliably";
  static readonly PERMISSIONS = {
    allowedCommandTypes: [
      CommandType.TASK_CREATE,
      CommandType.TASK_EXECUTE,
      CommandType.REPORT_SUBMIT
    ],
    forbiddenCommandTypes: [
      CommandType.DECISION_APPROVE,
      CommandType.DECISION_REJECT,
      CommandType.COMMAND_BLOCK
    ]
  } as const;

  readonly id = OpsAgent.ID;
  readonly role = OpsAgent.ROLE;
  readonly goal = OpsAgent.GOAL;
  readonly permissions = {
    allowedCommandTypes: [...OpsAgent.PERMISSIONS.allowedCommandTypes],
    forbiddenCommandTypes: [...OpsAgent.PERMISSIONS.forbiddenCommandTypes]
  };

  constructor(private readonly store: MemoryStore) {}

  async handle(command: Command, ctx: AgentContext): Promise<Command[]> {
    try {
      if (command.type === CommandType.TASK_CREATE) {
        const task = this.store.tasks.createTask({
          title: command.payload.title,
          description: command.payload.description,
          status: "OPEN",
          createdBy: command.from,
          assignedTo: this.id
        });

        ctx.logger.info("Task created by OpsAgent", {
          traceId: command.traceId,
          agentId: this.id,
          commandId: command.id,
          type: command.type,
          taskId: task.id
        });

        const executeCommand: Command<CommandType.TASK_EXECUTE> = {
          id: this.makeCommandId(task.id, "execute", 0),
          type: CommandType.TASK_EXECUTE,
          from: this.id,
          createdAt: ctx.clock.now().toISOString(),
          payload: {
            kind: CommandType.TASK_EXECUTE,
            taskId: task.id,
            executor: this.id
          },
          status: "PENDING",
          traceId: command.traceId
        };

        return [executeCommand];
      }

      if (command.type === CommandType.TASK_EXECUTE) {
        const task = this.store.tasks.getTask(command.payload.taskId);
        const traceId = command.traceId;

        if (task.status === "DONE") {
          ctx.logger.warn("Task execution skipped by OpsAgent", {
            traceId,
            agentId: this.id,
            commandId: command.id,
            type: command.type,
            taskId: task.id,
            reason: "already_done"
          });
          return [];
        }

        const attempt = task.retryCount + 1;
        ctx.logger.info("Task execution attempt by OpsAgent", {
          traceId,
          agentId: this.id,
          commandId: command.id,
          type: command.type,
          taskId: task.id,
          attempt,
          retryCount: task.retryCount,
          maxRetries: task.maxRetries
        });

        this.store.tasks.updateTask(task.id, {
          status: "IN_PROGRESS"
        });

        try {
          this.executeTask(task, command);
        } catch (error: unknown) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          const failedTask = this.store.tasks.updateTask(task.id, {
            status: "FAILED",
            retryCount: task.retryCount + 1,
            lastError: errorMessage
          });

          ctx.logger.error("Task execution failed by OpsAgent", {
            traceId,
            agentId: this.id,
            commandId: command.id,
            type: command.type,
            taskId: failedTask.id,
            retryCount: failedTask.retryCount,
            maxRetries: failedTask.maxRetries,
            error: errorMessage
          });

          if (failedTask.retryCount < failedTask.maxRetries) {
            ctx.logger.warn("Task retry scheduled by OpsAgent", {
              traceId,
              agentId: this.id,
              commandId: command.id,
              type: command.type,
              taskId: failedTask.id,
              retryCount: failedTask.retryCount,
              maxRetries: failedTask.maxRetries
            });

            const retryCommand: Command<CommandType.TASK_EXECUTE> = {
              id: this.makeCommandId(
                failedTask.id,
                "execute",
                failedTask.retryCount
              ),
              type: CommandType.TASK_EXECUTE,
              from: this.id,
              createdAt: ctx.clock.now().toISOString(),
              payload: {
                kind: CommandType.TASK_EXECUTE,
                taskId: failedTask.id,
                executor: this.id,
                input: command.payload.input
              },
              status: "PENDING",
              traceId
            };
            return [retryCommand];
          }

          ctx.logger.error("Task permanently failed by OpsAgent", {
            traceId,
            agentId: this.id,
            commandId: command.id,
            type: command.type,
            taskId: failedTask.id,
            retryCount: failedTask.retryCount,
            maxRetries: failedTask.maxRetries
          });

          const failedReportCommand: Command<CommandType.REPORT_SUBMIT> = {
            id: this.makeCommandId(
              failedTask.id,
              "report-failure",
              failedTask.retryCount
            ),
            type: CommandType.REPORT_SUBMIT,
            from: this.id,
            createdAt: ctx.clock.now().toISOString(),
            payload: {
              kind: CommandType.REPORT_SUBMIT,
              reportId: this.makeReportId(
                failedTask.id,
                "failure",
                failedTask.retryCount
              ),
              submittedBy: this.id,
              summary: `Task failed after ${failedTask.retryCount} attempt(s): ${errorMessage}`,
              relatedTaskId: failedTask.id
            },
            status: "PENDING",
            traceId
          };

          return [failedReportCommand];
        }

        this.store.tasks.updateTask(task.id, {
          status: "DONE",
          lastError: undefined
        });
        ctx.logger.info("Task execution completed by OpsAgent", {
          traceId,
          agentId: this.id,
          commandId: command.id,
          type: command.type,
          taskId: task.id
        });

        const reportCommand: Command<CommandType.REPORT_SUBMIT> = {
          id: this.makeCommandId(task.id, "report-success", task.retryCount),
          type: CommandType.REPORT_SUBMIT,
          from: this.id,
          createdAt: ctx.clock.now().toISOString(),
          payload: {
            kind: CommandType.REPORT_SUBMIT,
            reportId: this.makeReportId(task.id, "success", task.retryCount),
            submittedBy: this.id,
            summary: "Task executed successfully",
            relatedTaskId: task.id
          },
          status: "PENDING",
          traceId
        };

        return [reportCommand];
      }

      if (command.type === CommandType.REPORT_SUBMIT) {
        ctx.logger.info("Report submitted by OpsAgent", {
          traceId: command.traceId,
          agentId: this.id,
          commandId: command.id,
          type: command.type,
          taskId: command.payload.relatedTaskId,
          summary: command.payload.summary
        });
        return [];
      }

      ctx.logger.warn("OpsAgent ignored unsupported command", {
        traceId: command.traceId,
        agentId: this.id,
        commandId: command.id,
        type: command.type
      });
      return [];
    } catch (error: unknown) {
      ctx.logger.error("OpsAgent failed to handle command", {
        traceId: command.traceId,
        agentId: this.id,
        commandId: command.id,
        type: command.type,
        error: error instanceof Error ? error.message : String(error)
      });
      return [];
    }
  }

  private makeCommandId(
    taskId: string,
    action: "execute" | "report-success" | "report-failure",
    sequence: number
  ): string {
    return `command:${taskId}:${action}:${sequence}`;
  }

  private makeReportId(
    taskId: string,
    outcome: "success" | "failure",
    sequence: number
  ): string {
    return `report:${taskId}:${outcome}:${sequence}`;
  }

  private executeTask(
    task: Task,
    command: Command<CommandType.TASK_EXECUTE>
  ): void {
    const input = command.payload.input;
    if (!input || typeof input !== "object") {
      return;
    }

    const typedInput = input as Record<string, unknown>;
    if (typeof typedInput.failWith === "string" && typedInput.failWith.trim().length > 0) {
      throw new Error(typedInput.failWith);
    }

    if (typedInput.forceFail === true) {
      throw new Error("Forced task execution failure");
    }

    const failUntilRetryCount = typedInput.failUntilRetryCount;
    if (
      typeof failUntilRetryCount === "number" &&
      Number.isInteger(failUntilRetryCount) &&
      failUntilRetryCount >= 0 &&
      task.retryCount < failUntilRetryCount
    ) {
      throw new Error(
        `Forced task execution failure until retry ${failUntilRetryCount}`
      );
    }
  }
}

export default OpsAgent;
