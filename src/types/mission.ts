export type TaskStatus = "done" | "waiting_approval" | "pending" | "denied";

export interface MissionTask {
  id: string;
  label: string;
  agentId?: string;
  status: TaskStatus;
  /** Present when the task needs consequential authority. */
  request?: AuthorityRequest;
}

export interface AuthorityRequest {
  agentId: string;
  capability: string;
  category: string;
  amount: number;
  currency: string;
  dataScopes: string[];
  scope: "once" | "mission" | "session";
}

export interface Mandate {
  totalBudget: number;
  currency: string;
  categoryLimits: Record<string, number>;
  expiresInDays: number;
}

export interface Mission {
  id: string;
  title: string;
  rawGoal: string;
  status: "planning" | "running" | "waiting_approval" | "completed" | "failed";
  mandate: Mandate;
  committed: number;
  serviceFees: number;
  tasks: MissionTask[];
}

export interface ActivityEvent {
  id: string;
  at: Date;
  actor: string;
  message: string;
}
