import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandType, nowISO } from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createRuntimeScheduler } from "../arc/runtime/scheduler.js";

describe("runtime scheduler", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("enqueues daily tick and weekly report commands when enabled", () => {
    vi.useFakeTimers();

    const enqueued: string[] = [];
    let commandCounter = 0;
    const logStore = createLogStore();
    const logger = createLogger(logStore);

    const scheduler = createRuntimeScheduler({
      logger,
      enqueue: (command) => {
        enqueued.push(command.type);
      },
      dailyTick: {
        enabled: true,
        intervalMs: 1_000,
        runOnStart: true,
        createCommand: () => {
          commandCounter += 1;
          return {
            id: `cmd-daily-${commandCounter}`,
            type: CommandType.SYSTEM_TICK,
            from: "scheduler",
            createdAt: nowISO(),
            payload: {
              kind: CommandType.SYSTEM_TICK,
              tickAt: nowISO(),
              source: "test"
            },
            status: "PENDING",
            traceId: `trace-daily-${commandCounter}`
          };
        }
      },
      weeklyReport: {
        enabled: true,
        intervalMs: 2_000,
        runOnStart: true
      }
    });

    scheduler.start();
    expect(scheduler.isRunning()).toBe(true);
    expect(enqueued).toEqual([
      CommandType.SYSTEM_TICK,
      CommandType.WEEKLY_REPORT_TRIGGER
    ]);

    vi.advanceTimersByTime(2_000);
    expect(enqueued).toEqual([
      CommandType.SYSTEM_TICK,
      CommandType.WEEKLY_REPORT_TRIGGER,
      CommandType.SYSTEM_TICK,
      CommandType.SYSTEM_TICK,
      CommandType.WEEKLY_REPORT_TRIGGER
    ]);

    scheduler.stop();
    expect(scheduler.isRunning()).toBe(false);

    vi.advanceTimersByTime(5_000);
    expect(enqueued).toHaveLength(5);
  });
});
