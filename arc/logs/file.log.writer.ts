import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { LogEntry, LogWriter } from "./logger.js";

export interface CreateFileLogWriterOptions {
  append?: boolean;
}

function requireNonEmpty(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required`);
  }
}

export function createFileLogWriter(
  filePath: string,
  options: CreateFileLogWriterOptions = {}
): LogWriter {
  requireNonEmpty(filePath, "filePath");

  const absolutePath = resolve(filePath);
  const append = options.append ?? true;

  mkdirSync(dirname(absolutePath), { recursive: true });
  if (!append) {
    writeFileSync(absolutePath, "", "utf8");
  }

  return {
    addLog(entry: LogEntry): void {
      appendFileSync(absolutePath, `${JSON.stringify(entry)}\n`, "utf8");
    }
  };
}
