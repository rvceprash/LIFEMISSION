import type { AgentPassEvaluation, RegistryAgent } from "../../shared/agentify";

export interface EvaluationRequest {
  capabilityId: string;
  /** Transaction amount, required for transaction-mode capabilities. */
  amount?: number;
}

/**
 * Server-side AgentPass policy over registry data (fail closed). The decision comes from
 * the capability's mode and readiness stored in the registry, never from UI state.
 *  - unknown agent / not published / unverified / undeclared capability → denied
 *  - not executable (no approved integration) → denied
 *  - read → allowed
 *  - action → approval_required (human confirmation)
 *  - transaction → approval_required + mandate; missing amount → denied
 */
export function evaluateCapability(agent: RegistryAgent | null, req: EvaluationRequest): AgentPassEvaluation {
  const base = (over: Partial<AgentPassEvaluation>): AgentPassEvaluation => ({
    decision: "denied",
    reasons: [],
    agentId: agent?.id ?? "",
    capabilityId: req.capabilityId,
    mode: null,
    requiresApproval: true,
    requiresMandate: false,
    ...over,
  });

  if (!agent) return base({ reasons: ["Agent is not in the AgentMarket registry."] });
  if (agent.status !== "PUBLISHED") return base({ reasons: [`Agent status is ${agent.status}, not PUBLISHED.`] });
  if (agent.verificationStatus === "FAILED" || agent.verificationStatus === "UNVERIFIED") {
    return base({ reasons: [`Agent verification is ${agent.verificationStatus}.`] });
  }
  const cap = agent.capabilities.find((c) => c.id === req.capabilityId);
  if (!cap) return base({ reasons: [`Agent does not declare capability ${req.capabilityId}.`] });

  const requiresApproval = cap.mode !== "read" || cap.requiresApproval;
  const requiresMandate = cap.mode === "transaction";
  const common = { mode: cap.mode, requiresApproval, requiresMandate };

  const ex = cap.execution;
  if (!cap.executable && ex?.kind === "oaw-site-action" && ex.where === "provider-page") {
    return base({
      ...common,
      reasons: [
        `${cap.name} is a site action (effect "${ex.effect}") that runs only on the provider's own page; its action bridge does not share it with other sites.`,
        `Run it in the provider's own runtime: ${ex.runtimeUrl}`,
      ],
    });
  }
  if (!cap.executable) {
    return base({
      ...common,
      reasons: [
        `${cap.name} is detected but not executable: no approved integration (API, MCP or site action) exists.`,
        "The user must complete it on the provider's own website.",
      ],
    });
  }
  if (cap.mode === "read") return base({ ...common, decision: "allowed", reasons: ["Read-only capability."] });
  if (cap.mode === "action" && (ex?.kind === "a2a-agent" || ex?.kind === "mcp-server")) {
    return base({
      ...common,
      decision: "approval_required",
      reasons: [`Sending a task to the third-party ${ex.kind === "a2a-agent" ? "A2A agent" : "MCP server"} at ${new URL(ex.runtimeUrl).host} requires the user's explicit approval.`],
    });
  }
  if (cap.mode === "action" && ex?.kind === "oaw-peer-network") {
    return base({
      ...common,
      decision: "approval_required",
      reasons: [`Contacting the third-party agent network at ${new URL(ex.runtimeUrl).origin} requires the user's consent (Open Agentic Web §3.2).`],
    });
  }
  if (cap.mode === "action") return base({ ...common, decision: "approval_required", reasons: ["Creates external state: explicit human approval required."] });
  if (typeof req.amount !== "number" || !(req.amount > 0)) {
    return base({ ...common, reasons: ["Transaction amount is required for budget/mandate evaluation."] });
  }
  return base({
    ...common,
    decision: "approval_required",
    reasons: ["Commits money: explicit human approval and budget/mandate evaluation required."],
  });
}
