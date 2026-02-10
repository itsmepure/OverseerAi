import type { AgentContext } from "../core/agent.js";
import { CommandType, type Command } from "../core/command.js";
import type {
  AgentContract,
  ExternalInterface,
  ExternalToolScope
} from "../core/agentContract.js";
import type { Logger } from "../logs/logger.js";
import type { AgentContractStore } from "../memory/agentContract.store.js";

type ExternalGatewayInputCommand =
  | Command<CommandType.ANALYSIS_REQUEST>
  | Command<CommandType.TOOL_INVOKE>;

type ExternalGatewayOutputCommand =
  | Command<CommandType.ANALYSIS_RESPONSE>
  | Command<CommandType.TOOL_RESULT>
  | Command<CommandType.COMMAND_BLOCK>;

interface HttpResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

type HttpClient = (
  input: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  }
) => Promise<HttpResponse>;

export interface ExternalAgentGatewayOptions {
  contractStore: AgentContractStore;
  logger: Logger;
  fetchFn?: HttpClient;
  violationSuspendThreshold?: number;
  now?: () => Date;
}

const FORBIDDEN_EXTERNAL_COMMANDS = new Set<string>([
  CommandType.TASK_CREATE,
  CommandType.TASK_EXECUTE,
  CommandType.DECISION_PROPOSE,
  CommandType.DECISION_APPROVE,
  CommandType.DECISION_REJECT,
  CommandType.COMMAND_BLOCK
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function payloadSizeKb(payload: unknown): number {
  const asText = JSON.stringify(payload);
  const sizeBytes = Buffer.byteLength(asText, "utf8");
  return sizeBytes / 1024;
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error.name === "TimeoutError" ||
    error.name === "AbortError" ||
    error.message.toLowerCase().includes("timeout")
  );
}

export class ExternalAgentGateway {
  private readonly contractStore: AgentContractStore;
  private readonly logger: Logger;
  private readonly fetchFn: HttpClient;
  private readonly violationSuspendThreshold: number;
  private readonly now: () => Date;
  private readonly violationCountByAgent = new Map<string, number>();

  constructor(options: ExternalAgentGatewayOptions) {
    this.contractStore = options.contractStore;
    this.logger = options.logger;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.violationSuspendThreshold = options.violationSuspendThreshold ?? 3;
    this.now = options.now ?? (() => new Date());
  }

  async handle(command: Command, ctx: AgentContext): Promise<ExternalGatewayOutputCommand[]> {
    if (
      command.type !== CommandType.ANALYSIS_REQUEST &&
      command.type !== CommandType.TOOL_INVOKE
    ) {
      return [];
    }

    try {
      return await this.handleExternalRequest(command, ctx);
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      return [this.blockCommand(command, reason, ctx)];
    }
  }

  private async handleExternalRequest(
    command: ExternalGatewayInputCommand,
    ctx: AgentContext
  ): Promise<ExternalGatewayOutputCommand[]> {
    const contract = this.contractStore.getContract(command.payload.agentId);
    const contractInterface: ExternalInterface =
      command.type === CommandType.ANALYSIS_REQUEST
        ? "ANALYSIS_REQUEST"
        : "TOOL_INVOKE";

    const validationError = this.validateCommand(
      command,
      contract,
      contractInterface,
      ctx
    );
    if (validationError) {
      return [this.handleViolation(command, validationError, ctx)];
    }

    const sanitizedPayload =
      command.type === CommandType.ANALYSIS_REQUEST
        ? {
            traceId: command.traceId,
            caller: command.from,
            prompt: command.payload.prompt,
            context: command.payload.context,
            data: command.payload.data
          }
        : {
            traceId: command.traceId,
            caller: command.from,
            tool: command.payload.tool,
            input: command.payload.input
          };

    if (payloadSizeKb(sanitizedPayload) > contract.limits.maxPayloadKb) {
      return [
        this.handleViolation(
          command,
          `payload exceeds maxPayloadKb (${contract.limits.maxPayloadKb})`,
          ctx
        )
      ];
    }

    try {
      this.contractStore.enforceQuota(contract.agentId);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return [this.handleViolation(command, message, ctx)];
    }
    this.contractStore.recordUsage(contract.agentId);

    const path = command.type === CommandType.ANALYSIS_REQUEST ? "/analysis" : "/tool";
    const endpoint = `${contract.endpoint}${path}`;

    let response: HttpResponse;
    try {
      response = await this.fetchFn(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify(sanitizedPayload),
        signal: AbortSignal.timeout(contract.timeoutMs)
      });
    } catch (error: unknown) {
      if (isTimeoutError(error)) {
        this.contractStore.setStatus(contract.agentId, "SUSPENDED");
        return [this.handleViolation(command, "external request timeout", ctx, true)];
      }
      const message = error instanceof Error ? error.message : String(error);
      return [this.handleViolation(command, `external request failed: ${message}`, ctx)];
    }

    if (!response.ok) {
      return [
        this.handleViolation(
          command,
          `external request failed with status ${response.status}`,
          ctx
        )
      ];
    }

    const body = await response.json();
    if (isRecord(body) && typeof body.type === "string") {
      if (FORBIDDEN_EXTERNAL_COMMANDS.has(body.type)) {
        return [
          this.handleViolation(
            command,
            `external response attempted forbidden command '${body.type}'`,
            ctx
          )
        ];
      }
    }

    const mapped = this.mapResponse(command, contract, body, ctx);
    this.violationCountByAgent.delete(contract.agentId);
    return [mapped];
  }

  private validateCommand(
    command: ExternalGatewayInputCommand,
    contract: AgentContract,
    contractInterface: ExternalInterface,
    ctx: AgentContext
  ): string | undefined {
    if (contract.status !== "ACTIVE") {
      return `contract '${contract.agentId}' is not ACTIVE`;
    }

    if (new Date(contract.expiresAt).getTime() <= ctx.clock.now().getTime()) {
      return `contract '${contract.agentId}' is expired`;
    }

    if (!this.contractStore.isAllowed(contract.agentId, contractInterface, command.from)) {
      return `contract '${contract.agentId}' does not allow ${contractInterface} by ${command.from}`;
    }

    if (command.type === CommandType.TOOL_INVOKE) {
      const tool = command.payload.tool as ExternalToolScope;
      if (!contract.toolScope.includes(tool)) {
        return `tool '${command.payload.tool}' is outside contract scope`;
      }
    }

    return undefined;
  }

  private mapResponse(
    sourceCommand: ExternalGatewayInputCommand,
    contract: AgentContract,
    body: unknown,
    ctx: AgentContext
  ): ExternalGatewayOutputCommand {
    const traceId = sourceCommand.traceId;
    const createdAt = ctx.clock.now().toISOString();
    const from = `external-agent:${contract.agentId}`;

    if (sourceCommand.type === CommandType.ANALYSIS_REQUEST) {
      const normalized = isRecord(body) ? body : {};
      const summary =
        typeof normalized.summary === "string"
          ? normalized.summary
          : "External analysis completed";
      const recommendations = Array.isArray(normalized.recommendations)
        ? normalized.recommendations.filter(
            (item): item is string => typeof item === "string"
          )
        : [];

      return {
        id: `command:${sourceCommand.id}:analysis-response`,
        type: CommandType.ANALYSIS_RESPONSE,
        from,
        createdAt,
        payload: {
          kind: CommandType.ANALYSIS_RESPONSE,
          agentId: contract.agentId,
          summary,
          recommendations
        },
        status: "PENDING",
        traceId
      };
    }

    const normalized = isRecord(body) ? body : {};
    const resultValue = isRecord(normalized.result) ? normalized.result : { value: normalized.result };
    return {
      id: `command:${sourceCommand.id}:tool-result`,
      type: CommandType.TOOL_RESULT,
      from,
      createdAt,
      payload: {
        kind: CommandType.TOOL_RESULT,
        agentId: contract.agentId,
        tool: sourceCommand.payload.tool,
        result: resultValue
      },
      status: "PENDING",
      traceId
    };
  }

  private handleViolation(
    command: ExternalGatewayInputCommand,
    reason: string,
    ctx: AgentContext,
    suspendImmediately = false
  ): Command<CommandType.COMMAND_BLOCK> {
    const contractAgentId = command.payload.agentId;
    const current = this.violationCountByAgent.get(contractAgentId) ?? 0;
    const next = current + 1;
    this.violationCountByAgent.set(contractAgentId, next);

    if (suspendImmediately || next >= this.violationSuspendThreshold) {
      try {
        this.contractStore.setStatus(contractAgentId, "SUSPENDED");
      } catch {
        // Ignore status update failure to keep gateway fail-safe.
      }
    }

    return this.blockCommand(command, reason, ctx);
  }

  private blockCommand(
    command: ExternalGatewayInputCommand,
    reason: string,
    ctx: AgentContext
  ): Command<CommandType.COMMAND_BLOCK> {
    command.status = "BLOCKED";
    ctx.logger.warn("ExternalAgentGateway blocked command", {
      traceId: command.traceId,
      agentId: "external-agent-gateway",
      commandId: command.id,
      type: command.type,
      reason
    });

    return {
      id: `command:block:${command.id}`,
      type: CommandType.COMMAND_BLOCK,
      from: "external-agent-gateway",
      createdAt: this.now().toISOString(),
      payload: {
        kind: CommandType.COMMAND_BLOCK,
        originalCommandId: command.id,
        blockedCommandId: command.id,
        blockedBy: "external-agent-gateway",
        reason
      },
      status: "PENDING",
      traceId: command.traceId
    };
  }
}

export function createExternalAgentGateway(
  options: ExternalAgentGatewayOptions
): ExternalAgentGateway {
  return new ExternalAgentGateway(options);
}
