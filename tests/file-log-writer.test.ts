import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFileLogWriter } from "../arc/logs/file.log.writer.js";

describe("file log writer", () => {
  it("writes entries as json lines", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "overseerai-log-"));
    const filePath = join(tempDir, "log.txt");

    try {
      const writer = createFileLogWriter(filePath, { append: false });
      writer.addLog({
        level: "INFO",
        message: "hello",
        timestamp: "2026-02-07T00:00:00.000Z",
        metadata: {
          traceId: "trace-1",
          agentId: "agent-1",
          commandId: "cmd-1",
          type: "TASK_CREATE"
        }
      });

      const lines = readFileSync(filePath, "utf8").trim().split("\n");
      expect(lines).toHaveLength(1);
      const parsed = JSON.parse(lines[0] ?? "{}");
      expect(parsed.message).toBe("hello");
      expect(parsed.metadata.traceId).toBe("trace-1");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
