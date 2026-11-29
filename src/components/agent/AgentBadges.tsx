import type { Agent, AgentType, VerificationStatus } from "../../types/agent";

const TYPE_LABEL: Record<AgentType, string> = {
  community: "Community",
  "lifemission-native": "LifeMission native",
  "api-connected": "API-connected",
  agentified: "Agentified",
  "open-agentic-web": "Open Agentic Web",
  companion: "Companion",
};

export function AgentTypeBadge({ type }: { type: AgentType }) {
  return <span className={`badge type-${type}`}>{TYPE_LABEL[type]}</span>;
}

const VERIFY: Record<VerificationStatus, [string, string]> = {
  verified: ["Verified", ""],
  unverified: ["Unverified", "gold"],
  failed: ["Verification failed", "red"],
};

export function VerificationBadge({ agent }: { agent: Agent }) {
  const [label, cls] = VERIFY[agent.verificationStatus];
  return <span className={`badge ${cls}`}>{agent.isDemo ? `Demo · ${label.toLowerCase()}` : label}</span>;
}

export function AgentAvatar({ initials }: { initials: string }) {
  return (
    <div className="avatar" aria-hidden="true">
      {initials}
    </div>
  );
}

/** Highest maturity level the agent declares, e.g. "read" or "transaction". */
export function maxMaturity(agent: Agent): string {
  const order = ["read", "action", "transaction"];
  const levels = Object.values(agent.capabilityMaturity);
  return levels.sort((a, b) => order.indexOf(b) - order.indexOf(a))[0] ?? "read";
}
