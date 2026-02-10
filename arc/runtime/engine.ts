import type { CommandResult } from "../bus/command.bus.js";
import type { AgentContext, MemoryAdapter } from "../core/agent.js";
import type { Command } from "../core/command.js";
import type { Logger } from "../logs/logger.js";
import type { MemoryStore } from "../memory/types.js";

export interface CommandDispatcher {
  dispatch(command: Command, ctx: AgentContext): Promise<CommandResult>;
}

export interface RuntimeEngineOptions {
  memory?: MemoryAdapter;
  now?: () => Date;
}

export interface EngineCycleResult {
  processed: boolean;
  applied: boolean;
  sourceCommand?: Command;
  producedCommands: Command[];
}

export interface RunForeverOptions {
  intervalMs?: number;
  maxCycles?: number;
  runImmediately?: boolean;
  stopOnError?: boolean;
  stopWhenQueueEmpty?: boolean;
  signal?: AbortSignal;
  onError?: (error: unknown) => void;
}

export interface EngineLoopHandle {
  stop(): Promise<void>;
  done: Promise<void>;
  isRunning(): boolean;
}

function createInMemoryAdapter(): MemoryAdapter {
  const memory = new Map<string, unknown>();
  return {
    get<T = unknown>(key: string): T | undefined {
      return memory.get(key) as T | undefined;
    },
    set<T = unknown>(key: string, value: T): void {
      memory.set(key, value);
    },
    delete(key: string): void {
      memory.delete(key);
    }
  };
}

function propagateTraceId(command: Command, traceId?: string): Command {
  if (!traceId || command.traceId) {
    return command;
  }
  return { ...command, traceId };
}

export class RuntimeEngine {
  private readonly ctx: AgentContext;
  private activeLoop?: EngineLoopHandle;

  constructor(
    private readonly store: MemoryStore,
    private readonly bus: CommandDispatcher,
    private readonly logger: Logger,
    options: RuntimeEngineOptions = {}
  ) {
    const now = options.now ?? (() => new Date());
    this.ctx = {
      memory: options.memory ?? createInMemoryAdapter(),
      logger,
      clock: {
        now
      }
    };
  }

  async runOnce(): Promise<EngineCycleResult> {
    const sourceCommand = this.store.commandQueue.dequeue();
    if (!sourceCommand) {
      this.logger.info("Runtime engine idle: queue empty");
      return {
        processed: false,
        applied: false,
        producedCommands: []
      };
    }

    this.logger.info("Runtime engine dispatching command", {
      traceId: sourceCommand.traceId,
      agentId: sourceCommand.from,
      commandId: sourceCommand.id,
      type: sourceCommand.type
    });

    const result = await this.bus.dispatch(sourceCommand, this.ctx);
    const producedCommands = result.producedCommands.map((command) =>
      propagateTraceId(command, sourceCommand.traceId)
    );

    for (const command of producedCommands) {
      this.store.commandQueue.enqueue(command);
      this.logger.info("Runtime engine enqueued produced command", {
        traceId: command.traceId,
        agentId: command.from,
        commandId: command.id,
        type: command.type
      });
    }

    return {
      processed: true,
      applied: result.applied,
      sourceCommand,
      producedCommands
    };
  }

  runForever(options: RunForeverOptions = {}): EngineLoopHandle {
    if (this.activeLoop?.isRunning()) {
      throw new Error("runtime engine loop is already running");
    }

    const intervalMs = options.intervalMs ?? 1000;
    const runImmediately = options.runImmediately ?? true;
    const stopOnError = options.stopOnError ?? true;
    const stopWhenQueueEmpty = options.stopWhenQueueEmpty ?? false;

    let cycles = 0;
    let intervalRef: ReturnType<typeof setInterval> | undefined;
    let running = true;
    let stopping = false;
    let inFlight = false;

    let resolveDone: (() => void) | undefined;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const finalize = (): void => {
      if (!running) {
        return;
      }
      if (intervalRef) {
        clearInterval(intervalRef);
      }
      intervalRef = undefined;
      running = false;
      stopping = false;
      this.activeLoop = undefined;
      resolveDone?.();
    };

    const requestStop = (): void => {
      stopping = true;
      if (intervalRef) {
        clearInterval(intervalRef);
        intervalRef = undefined;
      }
      if (!inFlight) {
        finalize();
      }
    };

    const tick = async (): Promise<void> => {
      if (!running || stopping || inFlight) {
        return;
      }

      inFlight = true;
      try {
        const result = await this.runOnce();
        cycles += 1;
        if (stopWhenQueueEmpty && !result.processed) {
          requestStop();
        }
        if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
          requestStop();
        }
      } catch (error: unknown) {
        this.logger.error("Runtime engine cycle failed", {
          type: "ENGINE_ERROR",
          error: error instanceof Error ? error.message : String(error)
        });
        options.onError?.(error);
        if (stopOnError) {
          requestStop();
        }
      } finally {
        inFlight = false;
        if (stopping) {
          finalize();
        }
      }
    };

    if (options.signal) {
      if (options.signal.aborted) {
        requestStop();
      } else {
        options.signal.addEventListener("abort", requestStop, { once: true });
      }
    }

    intervalRef = setInterval(() => {
      void tick();
    }, intervalMs);

    if (runImmediately) {
      void tick();
    }

    const handle: EngineLoopHandle = {
      async stop(): Promise<void> {
        requestStop();
        await done;
      },
      done,
      isRunning(): boolean {
        return running;
      }
    };

    this.activeLoop = handle;
    return handle;
  }
}

export function createRuntimeEngine(
  store: MemoryStore,
  bus: CommandDispatcher,
  logger: Logger,
  options: RuntimeEngineOptions = {}
): RuntimeEngine {
  return new RuntimeEngine(store, bus, logger, options);
}
