import type { OawErrorCategory } from "../../shared/agentify";
import { oawTaskStatus, resultLimitations, type Mission, type MissionPeerHop, type MissionTaskResult, type OawExecutionEvidence } from "../../shared/missions";
import { redactSecrets } from "../activity/oawActivity";

/**
 * Validation for an OAW task result reported by the browser runtime (POST /api/missions/:id/results).
 * The server cannot re-run the browser execution, so it accepts only well-formed facts about a task
 * whose selected agent is an OAW agent, bounds every field, redacts credential-shaped text, and derives
 * the task status itself from the reported trace hops.
 */

const HOP_STATUS = new Set<MissionPeerHop["status"]>(["loading", "loaded", "ran", "failed", "skipped", "declined"]);
const CATEGORIES = new Set<OawErrorCategory>(["agentpass_denied", "approval_required", "peer_not_allowed", "consent_declined", "network_unreachable", "validation_failed", "peer_runtime_error", "budget_skipped", "model_unavailable", "invalid_request"]);
export const MAX_RESULT_TEXT = 8000;
const MAX_HOPS = 40;

const str = (v: unknown, max: number) => (typeof v === "string" ? redactSecrets(v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")).slice(0, max) : "");
const int = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : 0);
const iso = (v: unknown) => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
};
function cleanUrl(v: unknown): string {
  if (typeof v !== "string" || !v) return "";
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? `${u.origin}${u.pathname}`.slice(0, 300) : "";
  } catch {
    return "";
  }
}

export function sanitizeTaskResult(body: unknown, mission: Mission): MissionTaskResult | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const task = mission.tasks.find((t) => t.id === b.taskId);
  if (!task) return "taskId is not a task of this mission.";
  const sel = task.selected;
  if (!sel || sel.protocol !== "open-agentic-web" || !sel.networkUrl) return "Only tasks whose selected agent is an Open Agentic Web network can report a browser result.";
  if (sel.agentPass.decision === "denied") return "AgentPass blocks this task's agent.";
  if (b.agentId !== sel.agentId) return "agentId does not match the task's selected agent.";
  if (typeof b.executionId !== "string" || !/^oaw-[a-z0-9-]{6,64}$/.test(b.executionId)) return "executionId must look like oaw-<id>.";
  if (sel.agentPass.decision === "approval_required" && b.approvedByUser !== true) return "This task requires the user's approval.";
  if (!Array.isArray(b.hops) || b.hops.length > MAX_HOPS) return `hops must be an array of at most ${MAX_HOPS}.`;
  const hops: MissionPeerHop[] = b.hops.map((raw) => {
    const h = (raw ?? {}) as Record<string, unknown>;
    return {
      caller: str(h.caller, 120) || "LifeMission",
      peer: str(h.peer, 120),
      url: cleanUrl(h.url),
      host: str(h.host, 200),
      depth: int(h.depth, 10),
      status: HOP_STATUS.has(h.status as MissionPeerHop["status"]) ? (h.status as MissionPeerHop["status"]) : "failed",
      detail: str(h.detail, 240) || null,
      answerExcerpt: str(h.answerExcerpt, 400) || null,
    };
  });
  const ok = b.ok === true;
  const requestedInput = ok && b.requestedInput === true;
  const errRaw = (b.error ?? null) as Record<string, unknown> | null;
  const error = !ok ? { category: CATEGORIES.has(errRaw?.category as OawErrorCategory) ? (errRaw!.category as OawErrorCategory) : ("peer_runtime_error" as const), message: str(errRaw?.message, 300) || "Execution failed." } : null;
  const consent = (b.consent ?? {}) as Record<string, unknown>;
  const evidence: OawExecutionEvidence = {
    kind: "oaw",
    runtime: "official-oaw-browser-runtime",
    networkUrl: sel.networkUrl,
    modelMode: b.modelMode === "byok" ? "byok" : "runtime-mock",
    modelCalls: int(b.modelCalls, 1000),
    consent: { allowed: int(consent.allowed, 100), declined: int(consent.declined, 100) },
    hops,
    requestedInput,
  };
  const status = oawTaskStatus(ok, hops, sel.networkUrl, sel.agentName, requestedInput);
  const base = { status, agentName: sel.agentName, executionEvidence: evidence, error };
  return {
    missionId: mission.id,
    taskId: task.id,
    agentId: sel.agentId,
    protocol: "open-agentic-web",
    ...base,
    result: ok ? str(b.resultText, MAX_RESULT_TEXT) || null : null,
    approvedByUser: b.approvedByUser === true,
    agentPassDecision: sel.agentPass.decision,
    executionId: b.executionId,
    startedAt: iso(b.startedAt),
    completedAt: iso(b.completedAt),
    durationMs: int(b.latencyMs, 600_000),
    limitations: resultLimitations(base),
    pricing: sel.pricing,
  };
}
