export * from "./file.log.writer.js";
export * from "./log.store.js";
export * from "./logger.js";

export const logs = {
  logger: "Structured logger",
  store: "In-memory log store",
  fileWriter: "File log writer"
} as const;
