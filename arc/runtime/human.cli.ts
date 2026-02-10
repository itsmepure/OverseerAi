import { createInterface, type Interface } from "node:readline";
import { stdin, stdout } from "node:process";
import { CommandType, type Command } from "../core/command.js";
import { makeId, nowISO } from "../core/utils.js";
import type { Logger } from "../logs/logger.js";
import type { MemoryStore } from "../memory/types.js";

export interface HumanCliControllerOptions {
  store: MemoryStore;
  logger: Logger;
  agentId?: string;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  prompt?: string;
}

export class HumanCliController {
  private readonly store: MemoryStore;
  private readonly logger: Logger;
  private readonly agentId: string;
  private readonly input: NodeJS.ReadableStream;
  private readonly output: NodeJS.WritableStream;
  private readonly prompt: string;
  private rl?: Interface;
  private running = false;

  constructor(options: HumanCliControllerOptions) {
    this.store = options.store;
    this.logger = options.logger;
    this.agentId = options.agentId ?? "human-agent";
    this.input = options.input ?? stdin;
    this.output = options.output ?? stdout;
    this.prompt = options.prompt ?? "human-cli> ";
  }

  start(): void {
    if (this.running) {
      return;
    }

    this.rl = createInterface({
      input: this.input,
      output: this.output
    });
    this.running = true;

    this.write(
      "Human CLI started. Commands: list | approve <decisionId> | reject <decisionId> | exit"
    );
    this.rl.setPrompt(this.prompt);
    this.rl.prompt();

    this.rl.on("line", (line) => {
      void this.handleLine(line);
    });
    this.rl.on("close", () => {
      this.running = false;
    });
  }

  stop(): void {
    if (!this.running) {
      return;
    }

    this.running = false;
    this.rl?.close();
    this.rl = undefined;
  }

  isRunning(): boolean {
    return this.running;
  }

  async handleLine(rawLine: string): Promise<void> {
    const line = rawLine.trim();
    if (!this.running) {
      return;
    }

    if (line.length === 0) {
      this.rl?.prompt();
      return;
    }

    const [command, ...args] = line.split(/\s+/);

    if (command === "list") {
      this.handleList();
      this.rl?.prompt();
      return;
    }

    if (command === "approve" || command === "reject") {
      const decisionId = args[0] ?? "";
      if (decisionId.length === 0) {
        this.write(`Usage: ${command} <decisionId>`);
        this.logger.warn("CLI decision action missing decisionId", {
          agentId: this.agentId,
          traceId: "cli",
          type: command === "approve" ? CommandType.DECISION_APPROVE : CommandType.DECISION_REJECT
        });
        this.rl?.prompt();
        return;
      }

      this.handleDecisionAction(command, decisionId);
      this.rl?.prompt();
      return;
    }

    if (command === "exit") {
      this.logger.info("Human CLI exited", {
        agentId: this.agentId,
        traceId: "cli-exit",
        type: "CLI_EXIT"
      });
      this.stop();
      return;
    }

    this.write("Unknown command. Use: list | approve <decisionId> | reject <decisionId> | exit");
    this.logger.warn("Unknown CLI command", {
      agentId: this.agentId,
      traceId: "cli",
      type: "CLI_UNKNOWN",
      input: line
    });
    this.rl?.prompt();
  }

  private handleList(): void {
    const pending = this.store.decisions.listPendingDecisions();

    if (pending.length === 0) {
      this.write("No pending decisions.");
    } else {
      this.write("Pending decisions:");
      for (const decision of pending) {
        this.write(
          `${decision.id} | ${decision.title} | ${decision.proposedBy} | ${decision.createdAt}`
        );
      }
    }

    this.logger.info("CLI listed pending decisions", {
      agentId: this.agentId,
      traceId: "cli-list",
      type: "CLI_LIST",
      count: pending.length
    });
  }

  private handleDecisionAction(action: "approve" | "reject", decisionId: string): void {
    let decision;
    try {
      decision = this.store.decisions.getDecision(decisionId);
    } catch (error: unknown) {
      this.write(`Decision '${decisionId}' not found.`);
      this.logger.warn("CLI decision not found", {
        agentId: this.agentId,
        traceId: "cli",
        type: action === "approve" ? CommandType.DECISION_APPROVE : CommandType.DECISION_REJECT,
        decisionId,
        error: error instanceof Error ? error.message : String(error)
      });
      return;
    }

    if (decision.status !== "PROPOSED") {
      this.write(`Decision '${decisionId}' is already resolved.`);
      this.logger.warn("CLI decision already resolved; no action taken", {
        agentId: this.agentId,
        traceId: decision.traceId,
        type: action === "approve" ? CommandType.DECISION_APPROVE : CommandType.DECISION_REJECT,
        decisionId
      });
      return;
    }

    if (!decision.traceId) {
      this.write(`Decision '${decisionId}' has no traceId and cannot be processed.`);
      this.logger.warn("CLI decision missing traceId; no action taken", {
        agentId: this.agentId,
        traceId: "cli",
        type: action === "approve" ? CommandType.DECISION_APPROVE : CommandType.DECISION_REJECT,
        decisionId
      });
      return;
    }

    const nextCommand =
      action === "approve"
        ? this.createApproveCommand(decision.id, decision.traceId)
        : this.createRejectCommand(decision.id, decision.traceId);

    this.store.commandQueue.enqueue(nextCommand);
    this.write(
      `${action === "approve" ? "Approved" : "Rejected"} decision '${decision.id}', command queued.`
    );

    this.logger.info("CLI decision command enqueued", {
      agentId: this.agentId,
      traceId: decision.traceId,
      commandId: nextCommand.id,
      type: nextCommand.type,
      decisionId: decision.id
    });
  }

  private createApproveCommand(
    decisionId: string,
    traceId: string
  ): Command<CommandType.DECISION_APPROVE> {
    return {
      id: makeId("command"),
      type: CommandType.DECISION_APPROVE,
      from: this.agentId,
      createdAt: nowISO(),
      payload: {
        kind: CommandType.DECISION_APPROVE,
        decisionId,
        approvedBy: this.agentId,
        note: "Approved via CLI"
      },
      status: "PENDING",
      traceId
    };
  }

  private createRejectCommand(
    decisionId: string,
    traceId: string
  ): Command<CommandType.DECISION_REJECT> {
    return {
      id: makeId("command"),
      type: CommandType.DECISION_REJECT,
      from: this.agentId,
      createdAt: nowISO(),
      payload: {
        kind: CommandType.DECISION_REJECT,
        decisionId,
        rejectedBy: this.agentId,
        reason: "Rejected via CLI"
      },
      status: "PENDING",
      traceId
    };
  }

  private write(message: string): void {
    this.output.write(`${message}\n`);
  }
}

export function createHumanCliController(
  options: HumanCliControllerOptions
): HumanCliController {
  return new HumanCliController(options);
}
