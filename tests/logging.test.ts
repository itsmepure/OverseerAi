import { describe, expect, it } from "vitest";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";

describe("logging", () => {
  it("keeps only last N logs", () => {
    const store = createLogStore({ maxEntries: 2 });
    const logger = createLogger(store, { now: () => "2026-02-07T00:00:00.000Z" });

    logger.info("first");
    logger.warn("second");
    logger.error("third");

    const logs = store.listLogs();
    expect(logs).toHaveLength(2);
    expect(logs[0]?.message).toBe("second");
    expect(logs[1]?.message).toBe("third");
  });

  it("filters logs by traceId", () => {
    const store = createLogStore();
    const logger = createLogger(store, { now: () => "2026-02-07T00:00:00.000Z" });

    logger.info("cmd one", { traceId: "trace-1", commandId: "cmd-1" });
    logger.info("cmd two", { traceId: "trace-2", commandId: "cmd-2" });
    logger.warn("cmd one retry", { traceId: "trace-1", commandId: "cmd-1" });

    const traceLogs = store.listLogsByTrace("trace-1");
    expect(traceLogs).toHaveLength(2);
    expect(traceLogs.every((log) => log.metadata.traceId === "trace-1")).toBe(true);
  });
});
