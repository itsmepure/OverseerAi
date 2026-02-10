export type DecisionStatus = "PROPOSED" | "APPROVED" | "REJECTED";

export interface Decision {
  id: string;
  title: string;
  context: string;
  proposedBy: string;
  traceId?: string;
  status: DecisionStatus;
  createdAt: string;
  resolvedAt?: string;
  resolutionNote?: string;
}
