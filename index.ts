import { HumanAgent, OpsAgent, StrategistAgent } from "./arc/agents/index.js";
import { createCommandBus } from "./arc/bus/index.js";
import {
  CommandType,
  makeId,
  nowISO,
  type AgentContract,
  type Command
} from "./arc/core/index.js";
import {
  createCompositeLogWriter,
  createFileLogWriter,
  createLogStore,
  createLogger
} from "./arc/logs/index.js";
import { createAgentContractStore, createMemoryStore } from "./arc/memory/index.js";
import {
  createExternalAgentGateway,
  createHumanCliController,
  printStartupBanner,
  createRuntimeEngine
} from "./arc/runtime/index.js";

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "test") {
    printStartupBanner();
  }

  const store = createMemoryStore();
  const logStore = createLogStore({ maxEntries: 200 });
  const fileLogPath = "log.txt";
  const fileLogWriter = createFileLogWriter(fileLogPath);
  const logger = createLogger(createCompositeLogWriter([logStore, fileLogWriter]));
  const agentContractStore = createAgentContractStore();
  const externalContract: AgentContract = {
    agentId: "external-analysis-v1",
    owner: "overseerai",
    endpoint: "http://localhost:9999",
    allowedInterfaces: ["ANALYSIS_REQUEST", "TOOL_INVOKE"],
    callableBy: ["strategist-agent"],
    toolScope: ["CALCULATE", "SIMULATE", "PARSE", "FETCH_PUBLIC_DATA"],
    limits: {
      requestsPerHour: 100,
      maxPayloadKb: 64
    },
    timeoutMs: 2000,
    status: "ACTIVE",
    expiresAt: "2099-01-01T00:00:00.000Z"
  };
  agentContractStore.registerContract(externalContract);
  const externalAgentGateway = createExternalAgentGateway({
    contractStore: agentContractStore,
    logger
  });

  const commandBus = createCommandBus({
    decisionStore: store.decisions,
    externalAgentGateway
  });
  commandBus.registerAgent(new OpsAgent(store));
  commandBus.registerAgent(new HumanAgent(store));
  commandBus.registerAgent(new StrategistAgent(store));
  const engine = createRuntimeEngine(store, commandBus, logger);
  const humanCli = createHumanCliController({
    store,
    logger
  });

  const initialCommand: Command<CommandType.TASK_CREATE> = {
    id: makeId("command"),
    type: CommandType.TASK_CREATE,
    from: "system",
    createdAt: nowISO(),
    payload: {
      kind: CommandType.TASK_CREATE,
      title: "Initial ARC Ops Task",
      createdBy: "system",
      assignedTo: "ops-agent"
    },
    status: "PENDING",
    traceId: makeId("trace")
  };

  store.commandQueue.enqueue(initialCommand);
  logger.info("Initial TASK_CREATE command enqueued", {
    traceId: initialCommand.traceId,
    agentId: initialCommand.from,
    commandId: initialCommand.id,
    type: initialCommand.type
  });

  const seededDecision = store.decisions.createDecision({
    id: makeId("decision"),
    title: "Approve deployment task",
    context: "Ops wants to deploy task X",
    proposedBy: "ops-agent",
    status: "PROPOSED",
    createdAt: nowISO(),
    traceId: makeId("trace")
  });
  logger.info("Seeded pending decision", {
    agentId: "system",
    traceId: seededDecision.traceId,
    type: CommandType.DECISION_PROPOSE,
    decisionId: seededDecision.id
  });

  const loop = engine.runForever({
    intervalMs: 1000,
    runImmediately: true,
    stopOnError: true
  });
  humanCli.start();

  let shuttingDown = false;
  const shutdown = async (reason: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    logger.info("Shutting down runtime", {
      agentId: "system",
      traceId: "runtime-shutdown",
      type: "SYSTEM_SHUTDOWN",
      reason
    });

    if (humanCli.isRunning()) {
      humanCli.stop();
    }
    await loop.stop();

    for (let cycle = 0; cycle < 50; cycle += 1) {
      try {
        const result = await engine.runOnce();
        if (!result.processed) {
          break;
        }
      } catch (error: unknown) {
        logger.error("Runtime engine drain cycle failed", {
          type: "ENGINE_DRAIN_ERROR",
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }
  };

  process.once("SIGINT", () => {
    void shutdown("signal");
  });

  while (!shuttingDown) {
    if (!humanCli.isRunning()) {
      await shutdown("cli-exit");
      break;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200);
    });
  }

  await loop.done;

  const snapshot = store.snapshot();
  const logs = logStore.listLogs();
  const infoCount = logs.filter((entry) => entry.level === "INFO").length;
  const warnCount = logs.filter((entry) => entry.level === "WARN").length;
  const errorCount = logs.filter((entry) => entry.level === "ERROR").length;

  console.log("ARC OpsAgent flow completed");
  console.log(
    JSON.stringify(
      {
        tasks: snapshot.tasks,
        logsSummary: {
          total: logs.length,
          info: infoCount,
          warn: warnCount,
          error: errorCount
        },
        recentLogs: logs.slice(-10)
      },
      null,
      2
    )
  );
  console.log(`Log file path: ${fileLogPath}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
