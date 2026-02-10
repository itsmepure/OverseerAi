import { AgentRole, type Agent, type AgentContext } from "../core/agent.js";
import { CommandType, type Command } from "../core/command.js";
import type { Task } from "../core/task.js";
import type { MemoryStore } from "../memory/types.js";

function buildContext(tasks: Task[], failedTasks: Task[]): string {
  return [
    `Task snapshot: total=${tasks.length}`,
    `open=${tasks.filter((task) => task.status === "OPEN").length}`,
    `in_progress=${tasks.filter((task) => task.status === "IN_PROGRESS").length}`,
    `done=${tasks.filter((task) => task.status === "DONE").length}`,
    `failed=${failedTasks.length}`
  ].join("; ");
}

function buildProposedActions(tasks: Task[]): string[] {
  const openCount = tasks.filter((task) => task.status === "OPEN").length;
  const failedCount = tasks.filter((task) => task.status === "FAILED").length;

  return [
    `Prioritize completion of ${openCount} open task(s) this cycle`,
    `Review ${failedCount} failed task(s) before next execution window`,
    "Escalate strategic trade-offs to human approval"
  ];
}

function buildRisks(failedTasks: Task[]): string[] {
  if (failedTasks.length === 0) {
    return ["No critical operational risk detected in current snapshot"];
  }

  return [
    `${failedTasks.length} task(s) currently in FAILED status`,
    "Repeated retries may consume operational capacity"
  ];
}

export class StrategistAgent implements Agent {
  static readonly ID = "strategist-agent";
  static readonly ROLE = AgentRole.STRATEGIST;
  static readonly GOAL = "Analyze context and propose decisions";
  static readonly PERMISSIONS = {
    allowedCommandTypes: [CommandType.DECISION_PROPOSE],
    forbiddenCommandTypes: [
      CommandType.TASK_CREATE,
      CommandType.TASK_EXECUTE,
      CommandType.DECISION_APPROVE,
      CommandType.DECISION_REJECT,
      CommandType.COMMAND_BLOCK,
      CommandType.REPORT_SUBMIT
    ]
  } as const;

  readonly id = StrategistAgent.ID;
  readonly role = StrategistAgent.ROLE;
  readonly goal = StrategistAgent.GOAL;
  readonly permissions = {
    allowedCommandTypes: [...StrategistAgent.PERMISSIONS.allowedCommandTypes],
    forbiddenCommandTypes: [...StrategistAgent.PERMISSIONS.forbiddenCommandTypes]
  };

  constructor(private readonly store: MemoryStore) {}

  async handle(command: Command, ctx: AgentContext): Promise<Command[]> {
    if (command.type !== CommandType.SYSTEM_TICK) {
      return [];
    }

    const tasks = this.store.tasks.listTasks();
    const failedTasks = tasks.filter((task) => task.status === "FAILED");
    const traceId = command.traceId ?? `trace:${command.id}`;

    const proposal: Command<CommandType.DECISION_PROPOSE> = {
      id: `command:${command.id}:decision-propose`,
      type: CommandType.DECISION_PROPOSE,
      from: this.id,
      createdAt: ctx.clock.now().toISOString(),
      payload: {
        kind: CommandType.DECISION_PROPOSE,
        title: "Strategic alignment update",
        context: buildContext(tasks, failedTasks),
        proposedBy: this.id,
        proposedActions: buildProposedActions(tasks),
        risks: buildRisks(failedTasks),
        expectedOutcome: "Clear human-approved execution priorities for next cycle"
      },
      status: "PENDING",
      traceId
    };

    ctx.logger.info("StrategistAgent emitted decision proposal", {
      agentId: this.id,
      traceId,
      commandId: proposal.id,
      type: proposal.type
    });

    return [proposal];
  }
}

export default StrategistAgent;
