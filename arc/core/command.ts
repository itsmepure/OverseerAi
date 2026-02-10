export enum CommandType {
  TASK_CREATE = "TASK_CREATE",
  TASK_EXECUTE = "TASK_EXECUTE",
  REPORT_SUBMIT = "REPORT_SUBMIT",
  SYSTEM_TICK = "SYSTEM_TICK",
  WEEKLY_REPORT_TRIGGER = "WEEKLY_REPORT_TRIGGER",
  ANALYSIS_REQUEST = "ANALYSIS_REQUEST",
  ANALYSIS_RESPONSE = "ANALYSIS_RESPONSE",
  TOOL_INVOKE = "TOOL_INVOKE",
  TOOL_RESULT = "TOOL_RESULT",
  DECISION_PROPOSE = "DECISION_PROPOSE",
  DECISION_APPROVE = "DECISION_APPROVE",
  DECISION_REJECT = "DECISION_REJECT",
  COMMAND_BLOCK = "COMMAND_BLOCK"
}

export type CommandStatus = "PENDING" | "APPLIED" | "REJECTED" | "BLOCKED";

interface PayloadBase<TType extends CommandType> {
  kind: TType;
}

export interface TaskCreatePayload
  extends PayloadBase<CommandType.TASK_CREATE> {
  title: string;
  description?: string;
  createdBy: string;
  assignedTo?: string;
}

export interface TaskExecutePayload
  extends PayloadBase<CommandType.TASK_EXECUTE> {
  taskId: string;
  executor: string;
  input?: Record<string, unknown>;
}

export interface ReportSubmitPayload
  extends PayloadBase<CommandType.REPORT_SUBMIT> {
  reportId: string;
  submittedBy: string;
  summary: string;
  details?: string;
  relatedTaskId?: string;
}

export interface SystemTickPayload extends PayloadBase<CommandType.SYSTEM_TICK> {
  tickAt: string;
  source?: string;
}

export interface WeeklyReportTriggerPayload
  extends PayloadBase<CommandType.WEEKLY_REPORT_TRIGGER> {
  weekOf: string;
  requestedBy: string;
}

export interface AnalysisRequestPayload
  extends PayloadBase<CommandType.ANALYSIS_REQUEST> {
  agentId: string;
  prompt: string;
  context?: string;
  data?: Record<string, unknown>;
}

export interface AnalysisResponsePayload
  extends PayloadBase<CommandType.ANALYSIS_RESPONSE> {
  agentId: string;
  summary: string;
  recommendations: string[];
}

export interface ToolInvokePayload
  extends PayloadBase<CommandType.TOOL_INVOKE> {
  agentId: string;
  tool: string;
  input: Record<string, unknown>;
}

export interface ToolResultPayload
  extends PayloadBase<CommandType.TOOL_RESULT> {
  agentId: string;
  tool: string;
  result: Record<string, unknown>;
}

export interface DecisionProposePayload
  extends PayloadBase<CommandType.DECISION_PROPOSE> {
  title: string;
  context: string;
  proposedBy: string;
  proposedActions: string[];
  risks: string[];
  expectedOutcome: string;
}

export interface DecisionApprovePayload
  extends PayloadBase<CommandType.DECISION_APPROVE> {
  decisionId: string;
  approvedBy: string;
  note?: string;
}

export interface DecisionRejectPayload
  extends PayloadBase<CommandType.DECISION_REJECT> {
  decisionId: string;
  rejectedBy: string;
  reason: string;
}

export interface CommandBlockPayload
  extends PayloadBase<CommandType.COMMAND_BLOCK> {
  originalCommandId: string;
  blockedCommandId: string;
  blockedBy: string;
  reason: string;
}

export interface CommandPayloadByType {
  [CommandType.TASK_CREATE]: TaskCreatePayload;
  [CommandType.TASK_EXECUTE]: TaskExecutePayload;
  [CommandType.REPORT_SUBMIT]: ReportSubmitPayload;
  [CommandType.SYSTEM_TICK]: SystemTickPayload;
  [CommandType.WEEKLY_REPORT_TRIGGER]: WeeklyReportTriggerPayload;
  [CommandType.ANALYSIS_REQUEST]: AnalysisRequestPayload;
  [CommandType.ANALYSIS_RESPONSE]: AnalysisResponsePayload;
  [CommandType.TOOL_INVOKE]: ToolInvokePayload;
  [CommandType.TOOL_RESULT]: ToolResultPayload;
  [CommandType.DECISION_PROPOSE]: DecisionProposePayload;
  [CommandType.DECISION_APPROVE]: DecisionApprovePayload;
  [CommandType.DECISION_REJECT]: DecisionRejectPayload;
  [CommandType.COMMAND_BLOCK]: CommandBlockPayload;
}

export type CommandPayload = CommandPayloadByType[CommandType];

export type Command<TType extends CommandType = CommandType> =
  TType extends CommandType
    ? {
        id: string;
        type: TType;
        from: string;
        createdAt: string;
        payload: CommandPayloadByType[TType];
        status: CommandStatus;
        traceId?: string;
      }
    : never;

export type AnyCommand = {
  [TType in CommandType]: Command<TType>;
}[CommandType];
