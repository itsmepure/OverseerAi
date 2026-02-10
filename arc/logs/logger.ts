import { nowISO } from "../core/utils.js";
import type { CommandType } from "../core/command.js";

export interface LogMetadata {
  traceId?: string;
  agentId?: string;
  commandId?: string;
  type?: CommandType | string;
  [key: string]: unknown;
}

export type LogLevel = "INFO" | "WARN" | "ERROR";

export interface LogEntry {
  level: LogLevel;
  message: string;
  timestamp: string;
  metadata: LogMetadata;
}

export interface Logger {
  info(message: string, metadata?: LogMetadata): void;
  warn(message: string, metadata?: LogMetadata): void;
  error(message: string, metadata?: LogMetadata): void;
}

export interface LogWriter {
  addLog(entry: LogEntry): void;
}

export interface CreateLoggerOptions {
  now?: () => string;
}

export function createCompositeLogWriter(writers: LogWriter[]): LogWriter {
  if (writers.length === 0) {
    throw new Error("writers must contain at least one writer");
  }

  return {
    addLog(entry: LogEntry): void {
      for (const writer of writers) {
        writer.addLog(structuredClone(entry));
      }
    }
  };
}

export function createLogger(
  writer: LogWriter,
  options: CreateLoggerOptions = {}
): Logger {
  const now = options.now ?? nowISO;

  const write = (
    level: LogLevel,
    message: string,
    metadata: LogMetadata = {}
  ): void => {
    writer.addLog({
      level,
      message,
      timestamp: now(),
      metadata: { ...metadata }
    });
  };

  return {
    info(message, metadata): void {
      write("INFO", message, metadata);
    },
    warn(message, metadata): void {
      write("WARN", message, metadata);
    },
    error(message, metadata): void {
      write("ERROR", message, metadata);
    }
  };
}
