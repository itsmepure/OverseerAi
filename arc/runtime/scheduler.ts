import { CommandType, type Command } from "../core/command.js";
import { makeId, nowISO } from "../core/utils.js";
import type { Logger } from "../logs/logger.js";

export interface DailyTickOptions {
  enabled?: boolean;
  intervalMs?: number;
  runOnStart?: boolean;
  createCommand?: () => Command<CommandType.SYSTEM_TICK>;
}

export interface WeeklyReportOptions {
  enabled?: boolean;
  intervalMs?: number;
  runOnStart?: boolean;
  createCommand?: () => Command<CommandType.WEEKLY_REPORT_TRIGGER>;
}

export interface RuntimeSchedulerOptions {
  logger: Logger;
  enqueue(command: Command): void;
  dailyTick?: DailyTickOptions;
  weeklyReport?: WeeklyReportOptions;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

function defaultDailyTickCommand(): Command<CommandType.SYSTEM_TICK> {
  const tickAt = nowISO();
  return {
    id: makeId("command"),
    type: CommandType.SYSTEM_TICK,
    from: "scheduler",
    createdAt: tickAt,
    payload: {
      kind: CommandType.SYSTEM_TICK,
      tickAt,
      source: "daily"
    },
    status: "PENDING",
    traceId: makeId("trace")
  };
}

function defaultWeeklyReportCommand(): Command<CommandType.WEEKLY_REPORT_TRIGGER> {
  const createdAt = nowISO();
  return {
    id: makeId("command"),
    type: CommandType.WEEKLY_REPORT_TRIGGER,
    from: "scheduler",
    createdAt,
    payload: {
      kind: CommandType.WEEKLY_REPORT_TRIGGER,
      weekOf: createdAt.slice(0, 10),
      requestedBy: "scheduler"
    },
    status: "PENDING",
    traceId: makeId("trace")
  };
}

export class RuntimeScheduler {
  private dailyRef: ReturnType<typeof setInterval> | undefined;
  private weeklyRef: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(private readonly options: RuntimeSchedulerOptions) {}

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;

    const daily = this.options.dailyTick;
    if (daily?.enabled) {
      const enqueueDaily = (): void => {
        try {
          const command = (daily.createCommand ?? defaultDailyTickCommand)();
          this.options.enqueue(command);
          this.options.logger.info("Scheduler enqueued daily tick command", {
            traceId: command.traceId,
            agentId: command.from,
            commandId: command.id,
            type: command.type
          });
        } catch (error: unknown) {
          this.options.logger.error("Scheduler daily tick failed", {
            type: "SYSTEM_TICK",
            error: error instanceof Error ? error.message : String(error)
          });
        }
      };

      this.dailyRef = setInterval(enqueueDaily, daily.intervalMs ?? DAY_MS);
      if (daily.runOnStart) {
        enqueueDaily();
      }
    }

    const weekly = this.options.weeklyReport;
    if (weekly?.enabled) {
      const enqueueWeekly = (): void => {
        try {
          const command = (weekly.createCommand ?? defaultWeeklyReportCommand)();
          this.options.enqueue(command);
          this.options.logger.info("Scheduler enqueued weekly report command", {
            traceId: command.traceId,
            agentId: command.from,
            commandId: command.id,
            type: command.type
          });
        } catch (error: unknown) {
          this.options.logger.error("Scheduler weekly report trigger failed", {
            type: "WEEKLY_REPORT_TRIGGER",
            error: error instanceof Error ? error.message : String(error)
          });
        }
      };

      this.weeklyRef = setInterval(enqueueWeekly, weekly.intervalMs ?? WEEK_MS);
      if (weekly.runOnStart) {
        enqueueWeekly();
      }
    }
  }

  stop(): void {
    if (this.dailyRef) {
      clearInterval(this.dailyRef);
      this.dailyRef = undefined;
    }
    if (this.weeklyRef) {
      clearInterval(this.weeklyRef);
      this.weeklyRef = undefined;
    }
    this.running = false;
  }

  isRunning(): boolean {
    return this.running;
  }
}

export function createRuntimeScheduler(
  options: RuntimeSchedulerOptions
): RuntimeScheduler {
  return new RuntimeScheduler(options);
}
