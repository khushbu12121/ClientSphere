export type Role = "SALES_REP" | "SALES_MANAGER" | "MARKETING" | "SUPPORT" | "ADMIN";

export interface Me {
  id: string; email: string; fullName: string; role: Role; organizationId: string;
  teamIds: string[]; managedTeamIds: string[]; permissions: string[];
}

export type LeadStatus = "NEW" | "CONTACTED" | "QUALIFIED" | "UNQUALIFIED" | "CONVERTED";
export interface Lead {
  id: string; firstName: string; lastName: string; email: string | null; phone: string | null;
  companyName: string | null; jobTitle: string | null; source: string; status: LeadStatus; score: number;
  ownerId: string | null; teamId: string | null; version: number; createdAt: string; updatedAt: string;
  scoreFactors?: { factor: string; points: number; reason: string }[] | null;
  convertedContactId?: string | null; convertedCompanyId?: string | null; convertedOpportunityId?: string | null;
  customFields?: Record<string, unknown>;
}

export interface Contact {
  id: string; firstName: string; lastName: string; email: string | null; phone?: string | null; jobTitle: string | null;
  ownerId: string; version: number; createdAt: string;
  companies?: { id: string; name: string; jobTitle: string | null; isPrimary: boolean; startedAt: string | null; endedAt: string | null }[];
  opportunities?: { id: string; name: string; amount?: number; stageName: string; role: string | null }[];
  activities?: Activity[];
  customFields?: Record<string, unknown>;
}

export interface Company {
  id: string; name: string; domain: string | null; industry: string | null; employeeCount: number | null; annualRevenue?: number | null;
  website: string | null; phone: string | null; address: string | null; ownerId: string; version: number;
  contacts?: { id: string; firstName: string; lastName: string; jobTitle: string | null; isPrimary: boolean; endedAt: string | null }[];
  opportunities?: { id: string; name: string; amount?: number; expectedCloseDate: string | null; stageName: string; stageType: string }[];
  customFields?: Record<string, unknown>;
}

export type StageType = "OPEN" | "WON" | "LOST";
export interface Stage { id: string; name: string; position: number; stageType: StageType; defaultProbability: number; pipelineId: string }
export interface Pipeline { id: string; name: string; isDefault: boolean; stages: Stage[] }

export interface Opportunity {
  id: string; name: string; amount?: number; currency: string; probability: number; expectedCloseDate: string | null;
  closedAt: string | null; lostReason: string | null; stageId: string; pipelineId: string; ownerId: string; companyId: string | null;
  version: number; stageName?: string; stageType?: StageType; createdAt: string;
  stage?: { id: string; name: string; stageType: StageType };
  company?: { id: string; name: string } | null;
  collaborators?: { id: string; fullName: string; role: string; splitPercent: number }[];
  contacts?: { id: string; firstName: string; lastName: string; role: string | null }[];
  history?: { id: string; changedAt: string; fromStage: string | null; toStage: string; changedBy: string | null; amountAtChange?: number }[];
  customFields?: Record<string, unknown>;
}

export interface BoardCard {
  id: string; name: string; amount?: number; probability: number; expectedCloseDate: string | null; stageId: string;
  version: number; ownerId: string; ownerName: string | null; companyName: string | null;
}
export interface Board { pipeline: { id: string; name: string }; columns: { stage: Stage; count: number; totalAmount?: number; cards: BoardCard[] }[] }

export type ActivityType = "CALL" | "MEETING" | "EMAIL" | "NOTE" | "FOLLOW_UP";
export interface Activity {
  id: string; type: ActivityType; subject: string; body?: string | null; occurredAt: string; ownerId: string; ownerName?: string | null;
  durationMinutes?: number | null; leadId?: string | null; contactId?: string | null; companyId?: string | null; opportunityId?: string | null;
}

export type TaskStatus = "OPEN" | "IN_PROGRESS" | "DONE" | "CANCELLED";
export type TaskPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export interface Task {
  id: string; title: string; description: string | null; dueAt: string | null; remindAt: string | null; priority: TaskPriority;
  status: TaskStatus; assigneeId: string; assigneeName?: string | null; isOverdue?: boolean; completedAt: string | null;
  leadId: string | null; opportunityId: string | null; contactId: string | null;
}

export interface ImportJob {
  id: string; fileName: string; status: "UPLOADED" | "VALIDATED" | "COMMITTING" | "COMPLETED" | "FAILED";
  totalRows: number; validRows: number; invalidRows: number; duplicateRows: number; importedRows: number;
  createdAt: string; completedAt: string | null; createdByName?: string;
}
export interface ImportRow {
  id: string; rowNumber: number; status: "VALID" | "INVALID" | "DUPLICATE" | "IMPORTED" | "SKIPPED";
  raw: { column: string; value: string }[]; errors: string[];
  normalized: (Record<string, unknown> & { warnings?: string[]; score?: { score: number } | null; duplicates?: { match_type: string; blocking: boolean; similarity: number }[] }) | null;
}

export interface Workflow {
  id: string; name: string; trigger: string; conditions: unknown[]; actions: { type: string; [k: string]: unknown }[];
  isActive: boolean; maxExecutionsPerRecord: number; executionCounts?: Record<string, number>;
}
export interface Execution {
  id: string; workflowName: string; status: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "SKIPPED" | "DEAD";
  attempts: number; maxAttempts: number; lastError: string | null; runAt: string; createdAt: string; entityId: string;
}

export interface Integration {
  kind: string; label: string; isSandbox: boolean; status: "CONNECTED" | "DISCONNECTED" | "ERROR";
  lastSuccessAt: string | null; lastError: string | null; last24h: { succeeded: number; failed: number };
}

export interface Dashboard {
  period: { start: string; end: string };
  leads: null | { total: number; new: number; contacted: number; qualified: number; unqualified: number; converted: number; createdInPeriod: number; conversionRate: number | null; bySource: { source: string; count: number }[] };
  pipeline: null | {
    totalOpportunities: number; openOpportunities: number; pipelineValue?: number; winRate: number | null;
    wonInPeriod: { count: number; amount?: number }; lostInPeriod: { count: number; amount?: number };
    byStage: { stageId: string; stage: string; stageType: StageType; count: number; amount?: number }[];
  };
  forecast: null | ({ available: true; totals: { weighted: number; pipeline_amount: number; commit: number; best_case: number }; by_month: Record<string, { weighted: number; commit: number; best_case: number; pipeline: number }>; closed_won_in_period: number; excluded_overdue: { count: number; amount: number } } | { available: false; reason: string });
  recentActivities: null | Activity[];
  tasksDue: null | { id: string; title: string; dueAt: string; priority: TaskPriority; isOverdue: boolean }[];
}

export interface AuditEntry { id: string; action: string; entityType: string; entityId: string | null; actorName: string | null; changes: unknown; createdAt: string; requestId: string | null }
