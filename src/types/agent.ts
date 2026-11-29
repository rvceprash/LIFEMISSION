export type AgentType =
  | "open-agentic-web"
  | "community"
  | "lifemission-native"
  | "api-connected"
  | "agentified"
  | "companion";

export type CapabilityMaturity = "read" | "action" | "transaction";
export type AgentStatus = "draft" | "validating" | "live" | "unreachable" | "disabled";
export type VerificationStatus = "unverified" | "verified" | "failed";

export interface AgentPricing {
  model: "free" | "per-task" | "subscription" | "demo";
  amount?: number;
  currency?: string;
}

export interface Agent {
  id: string;
  name: string;
  initials: string;
  description: string;
  category: string;
  type: AgentType;
  providerName: string;
  manifestUrl?: string;
  networkUrl?: string;
  capabilities: string[];
  capabilityMaturity: Record<string, CapabilityMaturity>;
  status: AgentStatus;
  verificationStatus: VerificationStatus;
  pricing?: AgentPricing;
  /** True for seed/demo records that do not correspond to a reachable agent. */
  isDemo: boolean;
}
