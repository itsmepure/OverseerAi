import { describe, expect, it } from "vitest";
import { CommandType, type Command } from "../arc/core/command.js";
import { createMemoryStore } from "../arc/memory/memory.store.js";

function makeTaskCreateCommand(
  id: string,
  title: string
): Command<CommandType.TASK_CREATE> {
  return {
    id,
    type: CommandType.TASK_CREATE,
    from: "test-agent",
    createdAt: "2026-02-07T00:00:00.000Z",
    status: "PENDING",
    payload: {
      kind: CommandType.TASK_CREATE,
      title,
      createdBy: "test-agent"
    },
    traceId: `trace-${id}`
  };
}

describe("memory command queue", () => {
  it("supports enqueue, peekAll, and getById", () => {
    const store = createMemoryStore();
    const command = makeTaskCreateCommand("cmd-1", "First task");

    store.commandQueue.enqueue(command);

    expect(store.commandQueue.peekAll()).toHaveLength(1);
    expect(store.commandQueue.peekAll()[0]?.id).toBe("cmd-1");
    expect(store.commandQueue.getById("cmd-1").payload.title).toBe("First task");
  });

  it("dequeues in FIFO order", () => {
    const store = createMemoryStore();
    store.commandQueue.enqueue(makeTaskCreateCommand("cmd-1", "First task"));
    store.commandQueue.enqueue(makeTaskCreateCommand("cmd-2", "Second task"));

    const first = store.commandQueue.dequeue();
    const second = store.commandQueue.dequeue();
    const third = store.commandQueue.dequeue();

    expect(first?.id).toBe("cmd-1");
    expect(second?.id).toBe("cmd-2");
    expect(third).toBeUndefined();
  });

  it("throws for duplicate command id and missing command lookup", () => {
    const store = createMemoryStore();
    const command = makeTaskCreateCommand("cmd-1", "First task");
    store.commandQueue.enqueue(command);

    expect(() => store.commandQueue.enqueue(command)).toThrow(
      "command 'cmd-1' already exists"
    );
    expect(() => store.commandQueue.getById("missing")).toThrow(
      "command 'missing' not found"
    );
  });
});
