import { randomUUID } from "node:crypto";
import { OAW_ACTIVITY_TYPES, type AgentActivityEvent, type AgentPassDecision, type OawErrorCategory } from "../../shared/agentify";

/**
 * Persistence for the OAW BROWSER runtime trace (POST /api/activity/oaw).
 *
 * The peer networks ran in the user's browser; this endpoint only stores the browser's
 * evidence. It never fetches, proxies or executes anything. Every field is whitelisted,
 * truncated and secret-redacted: no prompts, answers, keys or headers are stored.
 */

export class OawActivityError extends Error {
  constructor(message: string) {
    super(message);
  }
}

const TYPES = new Set<string>(OAW_ACTIVITY_TYPES);
const CATEGORIES = new Set<OawErrorCategory>([
  "agentpass_denied",
  "approval_required",
  "peer_not_allowed",
  "consent_declined",
  "network_unreachable",
  "validation_failed",
  "peer_runtime_error",
  "budget_skipped",
  "model_unavailable",
  "invalid_request",
]);
const DECISIONS = new Set<AgentPassDecision>(["allowed", "approval_required", "denied"]);
export const MAX_OAW_EVENTS = 80;

/** Removes anything shaped like a credential (bearer tokens, provider keys). */
export function redactSecrets(s: string): string {
  return s
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|otk|pk|rk|key)[-_][A-Za-z0-9_-]{8,}/gi, "[redacted]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, "[redacted]");
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? redactSecrets(v.replace(/[\u0000-\u001f\u007f]/g, " ").trim()).slice(0, max) : "";
}

/** http(s) URL reduced to origin + path (query and fragment can carry tokens). */
function cleanUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 2000) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.origin}${u.pathname}`.slice(0, 300);
  } catch {
    return null;
  }
}

function hostOf(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  try {
    return new URL(v.includes("://") ? v : `https://${v}`).host.slice(0, 200) || null;
  } catch {
    return null;
  }
}

function iso(v: unknown, fallback: string): string {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : fallback;
}

export function sanitizeOawActivity(body: unknown, uid: string, now: Date): AgentActivityEvent[] {
  const b = (body ?? {}) as Record<string, unknown>;
  const executionId = typeof b.executionId === "string" && /^oaw-[a-z0-9-]{6,64}$/.test(b.executionId) ? b.executionId : null;
  if (!executionId) throw new OawActivityError("executionId must look like oaw-<id>.");
  const missionId = typeof b.missionId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(b.missionId) ? b.missionId : "oaw-lab";
  if (!Array.isArray(b.events) || b.events.length === 0 || b.events.length > MAX_OAW_EVENTS) {
    throw new OawActivityError(`events must be an array of 1–${MAX_OAW_EVENTS} items.`);
  }
  const received = now.getTime();
  const nowIso = now.toISOString();
  return b.events.map((raw, i) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    if (typeof e.eventType !== "string" || !TYPES.has(e.eventType)) throw new OawActivityError(`events[${i}].eventType is not an OAW activity type.`);
    const status = str(e.status, 40) || "ok";
    const category = typeof e.errorCategory === "string" && CATEGORIES.has(e.errorCategory as OawErrorCategory) ? (e.errorCategory as OawErrorCategory) : null;
    const latency = typeof e.latencyMs === "number" && Number.isFinite(e.latencyMs) && e.latencyMs >= 0 ? Math.min(Math.round(e.latencyMs), 600_000) : null;
    const networkUrl = cleanUrl(e.networkUrl);
    return {
      id: randomUUID(),
      executionId,
      missionId,
      actorUid: uid,
      actor: str(e.actor, 80) || "LifeMission",
      eventType: e.eventType as AgentActivityEvent["eventType"],
      summary: str(e.summary, 300),
      agentId: str(e.agentId, 100),
      agentName: str(e.agentName, 120),
      protocol: "open-agentic-web",
      capabilityId: str(e.capabilityId, 200),
      status,
      authorizationDecision: e.eventType === "agentpass.decision" && DECISIONS.has(status as AgentPassDecision) ? (status as AgentPassDecision) : null,
      endpointDomain: hostOf(e.origin) ?? (networkUrl ? new URL(networkUrl).host : null),
      errorCategory: category,
      startedAt: iso(e.startedAt, nowIso),
      completedAt: e.completedAt ? iso(e.completedAt, nowIso) : null,
      target: str(e.target, 80) || null,
      via: "oaw-browser-runtime",
      networkUrl,
      latencyMs: latency,
      // Receive time + index keeps the browser's order stable in the Activity timeline.
      at: new Date(received + i).toISOString(),
    } satisfies AgentActivityEvent;
  });
}
