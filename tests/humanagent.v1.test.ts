import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HumanAgent from "../arc/agents/human.agent.js";
import OpsAgent from "../arc/agents/ops.agent.js";
import { createCommandBus } from "../arc/bus/command.bus.js";
import { CommandType, type Command } from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger, type Logger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";
import { createRuntimeEngine, type RuntimeEngine } from "../arc/runtime/engine.js";

type Harness = {
  store: ReturnType<typeof createMemoryStore>;
  logStore: ReturnType<typeof createLogStore>;
  logger: Logger;
  engine: RuntimeEngine;
};

const FIXED_TIME = "2026-02-07T00:00:00.000Z";
const MAX_CYCLES = 20;

function setupHarness(): Harness {
  const store = createMemoryStore();
  const logStore = createLogStore({ maxEntries: 1000 });
  const logger = createLogger(logStore);
  const bus = createCommandBus();

  bus.registerAgent(new OpsAgent(store));
  bus.registerAgent(new HumanAgent(store));

  const engine = createRuntimeEngine(store, bus, logger);
  return { store, logStore, logger, engine };
}

function createProposedDecision(
  store: ReturnType<typeof createMemoryStore>,
  params: { id: string; traceId: string; title?: string }
): string {
  const decision = store.decisions.createDecision({
    id: params.id,
    title: params.title ?? "Approve deployment task",
    context: "Ops wants to deploy task X",
    proposedBy: "ops-agent",
    status: "PROPOSED",
    createdAt: FIXED_TIME,
    traceId: params.traceId
  });
  return decision.id;
}

function enqueueApprove(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    commandId: string;
    decisionId: string;
    from: string;
    traceId: string;
  }
): void {
  const command: Command<CommandType.DECISION_APPROVE> = {
    id: params.commandId,
    type: CommandType.DECISION_APPROVE,
    from: params.from,
    createdAt: FIXED_TIME,
    payload: {
      kind: CommandType.DECISION_APPROVE,
      decisionId: params.decisionId,
      approvedBy: params.from
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
}

function enqueueReject(
  store: ReturnType<typeof createMemoryStore>,
  params: {
    commandId: string;
    decisionId: string;
    from: string;
    traceId: string;
    reason: string;
  }
): void {
  const command: Command<CommandType.DECISION_REJECT> = {
    id: params.commandId,
    type: CommandType.DECISION_REJECT,
    from: params.from,
    createdAt: FIXED_TIME,
    payload: {
      kind: CommandType.DECISION_REJECT,
      decisionId: params.decisionId,
      rejectedBy: params.from,
      reason: params.reason
    },
    status: "PENDING",
    traceId: params.traceId
  };
  store.commandQueue.enqueue(command);
}

async function runUntilIdle(engine: RuntimeEngine, maxCycles = MAX_CYCLES): Promise<void> {
  for (let i = 0; i < maxCycles; i += 1) {
    const result = await engine.runOnce();
    if (!result.processed) {
      return;
    }
  }
  throw new Error(`Engine did not become idle within ${maxCycles} cycles`);
}

describe("HumanAgent v1", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = setupHarness();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("A) List Pending Decisions", () => {
    const traceId = "trace-pending-1";
    const decisionId = createProposedDecision(harness.store, {
      id: "decision-pending-1",
      traceId
    });

    const pending = harness.store.decisions.listPendingDecisions();
    const decision = harness.store.decisions.getDecision(decisionId);

    expect(pending.map((item) => item.id)).toContain(decisionId);
    expect(decision.status).toBe("PROPOSED");
    expect(decision.traceId).toBe(traceId);
  });

  it("B) Approve Decision (Happy Path)", async () => {
    const traceId = "trace-approve-1";
    const decisionId = createProposedDecision(harness.store, {
      id: "decision-approve-1",
      traceId
    });

    enqueueApprove(harness.store, {
      commandId: "cmd-approve-1",
      decisionId,
      from: "human-agent",
      traceId
    });

    await runUntilIdle(harness.engine);

    const decision = harness.store.decisions.getDecision(decisionId);
    const approveLogs = harness.logStore
      .listLogsByTrace(traceId)
      .filter((entry) => entry.message === "Decision approved by HumanAgent");

    expect(decision.status).toBe("APPROVED");
    expect(decision.resolvedAt).toBeDefined();
    expect(approveLogs).toHaveLength(1);
    expect(approveLogs[0]?.metadata.traceId).toBe(traceId);
  });

  it("C) Reject Decision (Happy Path)", async () => {
    const traceId = "trace-reject-1";
    const decisionId = createProposedDecision(harness.store, {
      id: "decision-reject-1",
      traceId
    });

    enqueueReject(harness.store, {
      commandId: "cmd-reject-1",
      decisionId,
      from: "human-agent",
      traceId,
      reason: "Insufficient rollout evidence"
    });

    await runUntilIdle(harness.engine);

    expect(harness.store.decisions.getDecision(decisionId).status).toBe("REJECTED");

    enqueueApprove(harness.store, {
      commandId: "cmd-approve-after-reject-1",
      decisionId,
      from: "human-agent",
      traceId
    });

    await runUntilIdle(harness.engine);

    const decisionAfterFollowUp = harness.store.decisions.getDecision(decisionId);
    const warningExists = harness.logStore
      .listLogsByTrace(traceId)
      .some((entry) => entry.message === "Decision already resolved; action ignored");

    expect(decisionAfterFollowUp.status).toBe("REJECTED");
    expect(warningExists).toBe(true);
  });

  it("D) Double Approval Protection", async () => {
    const traceId = "trace-double-approve-1";
    const decisionId = createProposedDecision(harness.store, {
      id: "decision-double-approve-1",
      traceId
    });

    enqueueApprove(harness.store, {
      commandId: "cmd-approve-first-1",
      decisionId,
      from: "human-agent",
      traceId
    });
    enqueueApprove(harness.store, {
      commandId: "cmd-approve-second-1",
      decisionId,
      from: "human-agent",
      traceId
    });

    await runUntilIdle(harness.engine);

    const decision = harness.store.decisions.getDecision(decisionId);
    const warningLogs = harness.logStore
      .listLogsByTrace(traceId)
      .filter((entry) => entry.message === "Decision already resolved; action ignored");
    const producedLogs = harness.logStore
      .listLogsByTrace(traceId)
      .filter((entry) => entry.message === "Runtime engine enqueued produced command");

    expect(decision.status).toBe("APPROVED");
    expect(warningLogs).toHaveLength(1);
    expect(producedLogs).toHaveLength(0);
    expect(harness.store.commandQueue.peekAll()).toHaveLength(0);
  });

  it("E) Permission Enforcement", async () => {
    const traceId = "trace-permission-1";
    const decisionId = createProposedDecision(harness.store, {
      id: "decision-permission-1",
      traceId
    });

    enqueueApprove(harness.store, {
      commandId: "cmd-permission-denied-1",
      decisionId,
      from: "ops-agent",
      traceId
    });

    vi.useFakeTimers();
    const loop = harness.engine.runForever({
      intervalMs: 1,
      runImmediately: true,
      maxCycles: 5,
      stopOnError: true
    });
    await vi.runAllTimersAsync();
    await loop.done;

    const decision = harness.store.decisions.getDecision(decisionId);
    const permissionLog = harness.logStore.listLogs().find(
      (entry) =>
        entry.message === "Runtime engine cycle failed" &&
        typeof entry.metadata.error === "string" &&
        entry.metadata.error.includes("Permission denied for ops-agent on DECISION_APPROVE")
    );

    expect(decision.status).toBe("PROPOSED");
    expect(permissionLog).toBeDefined();
  });

  it("F) Engine Stability", async () => {
    vi.useFakeTimers();
    const loop = harness.engine.runForever({
      intervalMs: 1,
      runImmediately: true,
      stopWhenQueueEmpty: true,
      maxCycles: 10
    });

    await vi.runAllTimersAsync();
    await loop.done;

    const idleLogged = harness.logStore
      .listLogs()
      .some((entry) => entry.message === "Runtime engine idle: queue empty");

    expect(loop.isRunning()).toBe(false);
    expect(idleLogged).toBe(true);
  });
});
