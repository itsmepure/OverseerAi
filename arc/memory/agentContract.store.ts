import type {
  AgentContract,
  AgentContractStatus,
  ExternalInterface
} from "../core/agentContract.js";

interface UsageWindow {
  hourKey: string;
  count: number;
}

export interface AgentContractStoreOptions {
  now?: () => Date;
}

export interface AgentContractStore {
  registerContract(contract: AgentContract): AgentContract;
  getContract(agentId: string): AgentContract;
  isAllowed(agentId: string, contractInterface: ExternalInterface, caller: string): boolean;
  recordUsage(agentId: string): void;
  enforceQuota(agentId: string): void;
  setStatus(agentId: string, status: AgentContractStatus): AgentContract;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function requireNonEmpty(value: unknown, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required`);
  }
}

function hourKey(date: Date): string {
  return date.toISOString().slice(0, 13);
}

export function createAgentContractStore(
  options: AgentContractStoreOptions = {}
): AgentContractStore {
  const now = options.now ?? (() => new Date());
  const contractsById = new Map<string, AgentContract>();
  const usageById = new Map<string, UsageWindow>();

  const getRequiredContract = (agentId: string): AgentContract => {
    requireNonEmpty(agentId, "agentId");
    const contract = contractsById.get(agentId);
    if (!contract) {
      throw new Error(`agent contract '${agentId}' not found`);
    }
    return contract;
  };

  const getUsage = (agentId: string): UsageWindow => {
    const key = hourKey(now());
    const existing = usageById.get(agentId);
    if (!existing || existing.hourKey !== key) {
      const next: UsageWindow = { hourKey: key, count: 0 };
      usageById.set(agentId, next);
      return next;
    }
    return existing;
  };

  return {
    registerContract(contract: AgentContract): AgentContract {
      requireNonEmpty(contract.agentId, "contract.agentId");
      requireNonEmpty(contract.owner, "contract.owner");
      requireNonEmpty(contract.endpoint, "contract.endpoint");
      if (contractsById.has(contract.agentId)) {
        throw new Error(`agent contract '${contract.agentId}' already exists`);
      }
      contractsById.set(contract.agentId, clone(contract));
      return clone(contract);
    },
    getContract(agentId: string): AgentContract {
      return clone(getRequiredContract(agentId));
    },
    isAllowed(
      agentId: string,
      contractInterface: ExternalInterface,
      caller: string
    ): boolean {
      const contract = getRequiredContract(agentId);
      if (contract.status !== "ACTIVE") {
        return false;
      }
      if (new Date(contract.expiresAt).getTime() <= now().getTime()) {
        return false;
      }
      if (!contract.allowedInterfaces.includes(contractInterface)) {
        return false;
      }
      if (!contract.callableBy.includes(caller)) {
        return false;
      }
      return true;
    },
    recordUsage(agentId: string): void {
      const usage = getUsage(agentId);
      usage.count += 1;
    },
    enforceQuota(agentId: string): void {
      const contract = getRequiredContract(agentId);
      const usage = getUsage(agentId);
      if (usage.count >= contract.limits.requestsPerHour) {
        throw new Error(
          `agent '${agentId}' quota exceeded (${usage.count}/${contract.limits.requestsPerHour})`
        );
      }
    },
    setStatus(agentId: string, status: AgentContractStatus): AgentContract {
      const contract = getRequiredContract(agentId);
      const updated = {
        ...contract,
        status
      };
      contractsById.set(agentId, clone(updated));
      return clone(updated);
    }
  };
}
