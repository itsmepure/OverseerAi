import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import { createHumanCliController } from "../arc/runtime/human.cli.js";
import { CommandType } from "../arc/core/command.js";

describe("human cli controller", () => {
  const controllers: Array<{ stop: () => void }> = [];

  afterEach(() => {
    for (const controller of controllers) {
      controller.stop();
    }
    controllers.length = 0;
  });

  it("enqueues DECISION_APPROVE command with decision traceId", async () => {
    const store = createMemoryStore();
    const logStore = createLogStore();
    const logger = createLogger(logStore);

    const decision = store.decisions.createDecision({
      title: "Approve budget",
      context: "Budget for Q1",
      proposedBy: "ops-agent",
      traceId: "trace-decision-1"
    });

    const input = new PassThrough();
    const output = new PassThrough();
    const controller = createHumanCliController({
      store,
      logger,
      input,
      output
    });
    controllers.push(controller);
    controller.start();

    await controller.handleLine(`approve ${decision.id}`);

    const queued = store.commandQueue.peekAll();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.type).toBe(CommandType.DECISION_APPROVE);
    expect(queued[0]?.traceId).toBe("trace-decision-1");
  });

  it("does nothing when decision is already resolved", async () => {
    const store = createMemoryStore();
    const logStore = createLogStore();
    const logger = createLogger(logStore);

    const decision = store.decisions.createDecision({
      title: "Approve launch",
      context: "Launch criteria met",
      proposedBy: "ops-agent",
      traceId: "trace-decision-2"
    });
    store.decisions.resolveDecision(decision.id, "approve");

    const input = new PassThrough();
    const output = new PassThrough();
    const controller = createHumanCliController({
      store,
      logger,
      input,
      output
    });
    controllers.push(controller);
    controller.start();

    await controller.handleLine(`approve ${decision.id}`);

    expect(store.commandQueue.peekAll()).toHaveLength(0);
    expect(
      logStore
        .listLogs()
        .some((entry) => entry.message === "CLI decision already resolved; no action taken")
    ).toBe(true);
  });
});
