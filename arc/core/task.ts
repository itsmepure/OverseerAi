export type TaskStatus = "OPEN" | "IN_PROGRESS" | "DONE" | "FAILED";

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  retryCount: number;
  maxRetries: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  assignedTo?: string;
}
