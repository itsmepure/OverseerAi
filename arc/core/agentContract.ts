export type ExternalInterface = "ANALYSIS_REQUEST" | "TOOL_INVOKE";

export type ExternalToolScope =
  | "CALCULATE"
  | "SIMULATE"
  | "PARSE"
  | "FETCH_PUBLIC_DATA";

export type AgentContractStatus = "ACTIVE" | "SUSPENDED";

export interface AgentContractLimits {
  requestsPerHour: number;
  maxPayloadKb: number;
}

export interface AgentContract {
  agentId: string;
  owner: string;
  endpoint: string;
  allowedInterfaces: ExternalInterface[];
  callableBy: string[];
  toolScope: ExternalToolScope[];
  limits: AgentContractLimits;
  timeoutMs: number;
  status: AgentContractStatus;
  expiresAt: string;
}
