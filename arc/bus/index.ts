export * from "./command.bus.js";
export * from "./permission.checker.js";

export const bus = {
  commandBus: "Command routing bus",
  permissionChecker: "Agent permission checker"
} as const;
