import { describe, expect, it } from "vitest";
import HumanAgent from "../arc/agents/human.agent.js";
import {
  CommandType,
  nowISO,
  type AgentContext,
  type Command
} from "../arc/core/index.js";
import { createLogStore } from "../arc/logs/log.store.js";
import { createLogger } from "../arc/logs/logger.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";

function createContext(): AgentContext {
  return {
    memory: {
      get<T>(_key: string): T | undefined {
        return undefined;
      },
      set<T>(_key: string, _value: T): void {},
      delete(_key: string): void {}
    },
    logger: createLogger(createLogStore()),
    clock: {
      now(): Date {
        return new Date("2026-02-07T00:00:00.000Z");
      }
    }
  };
}

describe("human agent", () => {
  it("resolves a proposed decision on DECISION_APPROVE command", async () => {
    const store = createMemoryStore();
    const agent = new HumanAgent(store);
    const ctx = createContext();
    const decision = store.decisions.createDecision({
      title: "Approve release",
      context: "Release v1",
      proposedBy: "ops-agent",
      traceId: "trace-1"
    });

    const approveCommand: Command<CommandType.DECISION_APPROVE> = {
      id: "cmd-approve",
      type: CommandType.DECISION_APPROVE,
      from: "ops-agent",
      createdAt: nowISO(),
      payload: {
        kind: CommandType.DECISION_APPROVE,
        decisionId: decision.id,
        approvedBy: "ops-agent"
      },
      status: "PENDING",
      traceId: "trace-1"
    };

    const produced = await agent.handle(approveCommand, ctx);
    expect(produced).toHaveLength(0);
    expect(store.decisions.getDecision(decision.id).status).toBe("APPROVED");
  });
});
