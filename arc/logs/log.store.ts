import type { LogEntry } from "./logger.js";

export interface LogStore {
  addLog(entry: LogEntry): void;
  listLogs(): LogEntry[];
  listLogsByTrace(traceId: string): LogEntry[];
}

export interface CreateLogStoreOptions {
  maxEntries?: number;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function requireNonEmpty(value: unknown, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required`);
  }
}

export function createLogStore(options: CreateLogStoreOptions = {}): LogStore {
  const maxEntries = options.maxEntries ?? 100;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error("maxEntries must be a positive integer");
  }

  const entries: LogEntry[] = [];

  return {
    addLog(entry: LogEntry): void {
      const storedEntry = clone(entry);
      entries.push(storedEntry);

      if (entries.length > maxEntries) {
        entries.splice(0, entries.length - maxEntries);
      }
    },
    listLogs(): LogEntry[] {
      return entries.map((entry) => clone(entry));
    },
    listLogsByTrace(traceId: string): LogEntry[] {
      requireNonEmpty(traceId, "traceId");
      return entries
        .filter((entry) => entry.metadata.traceId === traceId)
        .map((entry) => clone(entry));
    }
  };
}
