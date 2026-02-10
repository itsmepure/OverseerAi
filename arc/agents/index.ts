export * from "./guard.agent.js";
export * from "./human.agent.js";
export * from "./ops.agent.js";
export * from "./strategist.agent.js";

export const agents = {
  guard: "GUARD agent",
  strategist: "STRATEGIST agent",
  ops: "OPS agent",
  human: "HUMAN agent"
} as const;
