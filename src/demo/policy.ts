/**
 * DEMO-ONLY client-side policy evaluation, used to drive the prototype UI.
 * Per the architecture guide (§4.1, §7.3) the real AgentPass policy must run
 * on the backend and fail closed; this module must not be used as a security
 * boundary.
 */
import type { AuthorityRequest, Mandate } from "../types/mission";

export type PolicyDecision = "allowed" | "approval_required" | "denied";

export interface PolicyCheck {
  label: string;
  ok: boolean;
  /** True when the check passed but still requires a human decision. */
  needsApproval?: boolean;
  detail?: string;
}

export interface PolicyResult {
  decision: PolicyDecision;
  checks: PolicyCheck[];
}

export const SENSITIVE_SCOPES = new Set([
  "pickup_address", "destination_address", "home_address", "phone", "email",
]);

export function evaluateRequest(req: AuthorityRequest, mandate: Mandate, committed: number): PolicyResult {
  const limit = mandate.categoryLimits[req.category];
  const remaining = mandate.totalBudget - committed;
  const sensitive = req.dataScopes.filter((s) => SENSITIVE_SCOPES.has(s));
  const fmt = (n: number) => `$${n.toLocaleString("en-US")}`;

  const checks: PolicyCheck[] = [
    { label: `Category: ${req.category}`, ok: limit !== undefined, detail: limit === undefined ? "No mandate for this category" : undefined },
    {
      label: limit === undefined ? `${fmt(req.amount)} — no category limit` : `${fmt(req.amount)} ${req.amount <= limit ? "≤" : ">"} ${fmt(limit)} ${req.category.toLowerCase()} limit`,
      ok: limit !== undefined && req.amount <= limit,
    },
    { label: `${fmt(req.amount)} within remaining budget (${fmt(remaining)})`, ok: req.amount <= remaining },
  ];
  if (sensitive.length) {
    checks.push({ label: `Sensitive data requested: ${sensitive.join(", ")}`, ok: true, needsApproval: true, detail: "Shared only for this task" });
  }

  // Fail closed: any failed check denies.
  if (checks.some((c) => !c.ok)) return { decision: "denied", checks };
  if (req.amount > 0 || sensitive.length) return { decision: "approval_required", checks };
  return { decision: "allowed", checks };
}
