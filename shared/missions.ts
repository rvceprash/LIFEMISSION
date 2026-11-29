import { pricingLabel, type AgentPassDecision, type AgentPricing, type AgentProtocol, type ExecutionErrorCategory, type ExecutionReadinessState, type OawErrorCategory, type VerificationStatus } from "./agentify";

/**
 * LifeMission Planner v1: natural-language mission → LLM decomposition → AgentMarket retrieval →
 * readiness filtering → LLM semantic ranking (validated) → AgentPass → proposed plan. Planning never
 * contacts a remote agent; execution is a separate, later step.
 */

export type MissionStatus = "PLANNING" | "PLAN_READY" | "AWAITING_APPROVAL" | "RUNNING" | "COMPLETED" | "COMPLETED_WITH_LIMITATIONS" | "FAILED";
export type TaskEffect = "read" | "action" | "transaction";

/** One task of the LLM decomposition (validated server-side). */
export interface MissionTaskSpec {
  id: string;
  intent: string;
  description: string;
  searchTerms: string[];
  effect: TaskEffect;
  requiredCapabilities: string[];
  optionalCapabilities: string[];
}

export interface MissionConstraints {
  location: string | null;
  deadline: string | null;
}

export interface MissionBudget {
  amount: number;
  currency: string;
}

/** Validated output of the decomposition step. */
export interface MissionDecomposition {
  goal: string;
  summary: string;
  tasks: MissionTaskSpec[];
  constraints: MissionConstraints;
  budget: MissionBudget | null;
}

/** Badges shown for a planned agent (derived from registry evidence, never from the LLM). */
export type PlannedAgentBadge = "a2a" | "open-agentic-web" | "nanda" | "lifemission-native" | "verified" | "partially-verified" | "executable" | "approval-required";

/** Whether the agent needs its OWN credential (that LifeMission does not hold) to do useful work. Evidence-based. */
export type CredentialRequirement = "REQUIRED" | "OPTIONAL" | "NONE" | "UNKNOWN";
/** LifeMission's view of whether a mission can actually use the agent (separate from AgentMarket execution readiness). */
export type MissionUsability = "READY" | "REQUIRES_CREDENTIAL" | "REQUIRES_USER_INPUT" | "UNAVAILABLE";

export interface PlannedCandidate {
  agentId: string;
  agentName: string;
  providerName: string;
  protocol: AgentProtocol | null;
  /** Where the record came from: "nanda", "open-agentic-web", "agentify", … */
  sources: string[];
  verificationStatus: VerificationStatus;
  executionState: ExecutionReadinessState;
  capabilityId: string;
  capabilityName: string;
  /** LLM capability-fit score, 0..1. */
  score: number;
  reason: string;
  matchedSkills: string[];
  agentPass: { decision: AgentPassDecision; reasons: string[] };
  pricing: string;
  /** The registry's structured pricing (AgentMarket/provider metadata). Never estimated. Missing on older plans. */
  pricingInfo?: AgentPricing | null;
  /** Open Agentic Web agents: the publisher's network URL (registry `oaw.networkUrl`), run in the browser. */
  networkUrl?: string | null;
  credentialRequirement?: CredentialRequirement;
  /** Why the credential requirement is what it is (e.g. "Asked for an API key when LifeMission called it"). */
  credentialEvidence?: string | null;
  missionUsability?: MissionUsability;
  /** "llm": validated LLM ranking. "deterministic-fallback": ranked from AgentMarket evidence because no valid LLM ranking existed. */
  rankingSource?: "llm" | "deterministic-fallback";
  badges: PlannedAgentBadge[];
}

export type PlannedTaskStatus = "assigned" | "approval_required" | "blocked" | "unassigned";

export interface TaskDiscovery {
  /** Registry agents with any lexical match for the task. */
  matched: number;
  /** Candidates handed to the semantic ranker (all EXECUTABLE_NOW). */
  candidatePool: number;
  /** Matching agents that were excluded, grouped by reason. */
  excluded: { reason: string; count: number }[];
}

export interface PlannedTask extends MissionTaskSpec {
  status: PlannedTaskStatus;
  selected: PlannedCandidate | null;
  /** The next-best usable candidates (the user can switch later). */
  alternatives: PlannedCandidate[];
  discovery: TaskDiscovery;
  note: string | null;
}

export interface MissionTeamMember {
  agentId: string;
  agentName: string;
  protocol: AgentProtocol | null;
  badges: PlannedAgentBadge[];
  taskIds: string[];
}

export interface Mission {
  id: string;
  ownerUid: string;
  originalRequest: string;
  goal: string;
  summary: string;
  status: MissionStatus;
  tasks: PlannedTask[];
  selectedAgents: MissionTeamMember[];
  constraints: MissionConstraints;
  budget: MissionBudget | null;
  planner: { provider: string; model: string; registryAgents: number; executableAgents: number; warnings?: string[] } | null;
  error: { code: string; message: string } | null;
  /** False until the user approved and ran a task. Planning itself never invokes a remote agent. */
  executionStarted: boolean;
  /** Per-task execution results, any protocol (missing on older missions; older OAW-only shapes are read via normalizeTaskResult). */
  results?: MissionTaskResult[];
  /** Results replaced when the user switched a task to another agent ("Try another agent"); kept for audit. */
  supersededResults?: MissionTaskResult[];
  /** Built from `results` once every runnable task has run (missing until then). */
  receipt?: MissionReceipt | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------------------------
// Planning stages (streamed by POST /api/missions with Accept: application/x-ndjson)
// ---------------------------------------------------------------------------------------------

export type PlanningStage = "interpret" | "discover" | "readiness" | "match" | "authorize" | "team";
export const PLANNING_STAGES: { id: PlanningStage; label: string }[] = [
  { id: "interpret", label: "Understanding your goal" },
  { id: "discover", label: "Finding capable agents" },
  { id: "readiness", label: "Checking execution readiness" },
  { id: "match", label: "Matching agents to your tasks" },
  { id: "authorize", label: "Evaluating trust and permissions" },
  { id: "team", label: "Building your agent team" },
];
export type PlanningStreamEvent =
  | { type: "stage"; stage: PlanningStage; state: "started" | "completed" }
  | { type: "result"; mission: Omit<Mission, "ownerUid"> }
  | { type: "error"; status: number; code: string; message: string; missionId?: string };

// ---------------------------------------------------------------------------------------------
// Execution: one protocol-neutral task result for every protocol, and the Mission Receipt
// ---------------------------------------------------------------------------------------------

/** One peer hop observed in the OAW runtime trace (never inferred from an answer). */
export interface MissionPeerHop {
  caller: string;
  peer: string;
  url: string;
  host: string;
  depth: number;
  status: "loading" | "loaded" | "ran" | "failed" | "skipped" | "declined";
  detail: string | null;
  /** The runtime's own preview of that network's answer (≤300 chars), when it ran. */
  answerExcerpt: string | null;
}

/**
 * completed: the agent did the assigned (prepare-only) work.
 * completed_with_limitations: it answered, but part of its own delegation was skipped/declined/failed.
 * action_required: the agent stopped to ask for more input or a consequential step (booking, payment…);
 *   LifeMission did not continue (fail closed). failed: no usable answer.
 */
export type TaskResultStatus = "completed" | "completed_with_limitations" | "action_required" | "failed";
export type ExecutableProtocol = "open-agentic-web" | "a2a";

/** OAW evidence: from the official runtime's trace in the user's browser. */
export interface OawExecutionEvidence {
  kind: "oaw";
  runtime: "official-oaw-browser-runtime";
  networkUrl: string;
  modelMode: "runtime-mock" | "byok";
  modelCalls: number;
  consent: { allowed: number; declined: number };
  hops: MissionPeerHop[];
  /** The agent answered with a form/choice asking for more input. */
  requestedInput: boolean;
}

/** A2A evidence: from the server's existing A2A adapter (no payloads, no headers). */
export interface A2aExecutionEvidence {
  kind: "a2a";
  adapter: "server-a2a-adapter";
  version: string | null;
  binding: string | null;
  endpointDomain: string | null;
  method: "SendMessage";
  remoteTaskId: string | null;
  remoteState: string | null;
  httpStatus: number | null;
  routerExecutionId: string;
  /** The answer asked for a credential (API key, token, sign-in) instead of doing the task. */
  credentialGate?: boolean;
}

export interface MissionTaskResult {
  missionId: string;
  taskId: string;
  agentId: string;
  agentName: string;
  protocol: ExecutableProtocol;
  status: TaskResultStatus;
  /** The agent's normalized answer (owner-only; never written to Agent Activity). */
  result: string | null;
  error: { category: ExecutionErrorCategory | OawErrorCategory; message: string } | null;
  approvedByUser: boolean;
  agentPassDecision: AgentPassDecision;
  executionId: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  limitations: string[];
  /** The registry's published pricing label for this agent (never estimated). */
  pricing: string;
  executionEvidence: OawExecutionEvidence | A2aExecutionEvidence;
}

export interface MissionReceipt {
  missionId: string;
  status: MissionStatus;
  goal: string;
  tasks: { taskId: string; intent: string; agentName: string | null; protocol: string | null; status: TaskResultStatus | "not_executed"; reason: string | null }[];
  agentsSelected: string[];
  agentsContacted: string[];
  peersCompleted: string[];
  peersSkipped: { name: string; reason: string }[];
  peersDeclined: string[];
  peersFailed: { name: string; reason: string }[];
  protocolsUsed: string[];
  approvalsGranted: string[];
  consentCards: { allowed: number; declined: number };
  tasksNotExecuted: { taskId: string; intent: string; reason: string }[];
  limitations: string[];
  durationMs: number;
  modelCalls: number;
  modelModes: ("runtime-mock" | "byok")[];
  pricing: { agentName: string; label: string; known: boolean }[];
  budget: MissionBudget | null;
  knownCommittedCost: number;
  createdAt: string;
}

export const PROTOCOL_LABEL: Record<string, string> = { "open-agentic-web": "Open Agentic Web", a2a: "A2A", mcp: "MCP" };
const LIMIT_RE = /limit|deadline/i;

/** Human reason for a runtime skip/decline/failure. */
export function hopReason(h: MissionPeerHop): string {
  if (h.status === "declined") return "you declined the consent card";
  if (h.status === "skipped") return h.detail && LIMIT_RE.test(h.detail) ? "runtime interaction limit" : "skipped by the runtime";
  if (h.status === "failed") return "could not be reached";
  return h.status;
}

/**
 * The hops worth reporting: the first-hop network plus each DISTINCT nested network. Call-backs to a
 * network that already ran in this request (each CONTINUITY peer lists CONTINUITY as a partner; the
 * runtime skips or the user declines those) are not separate work and are left out.
 */
export function summarizeHops(hops: MissionPeerHop[], firstHopUrl: string, firstHopName: string) {
  const first = hops.find((h) => h.caller === "LifeMission" && h.url === firstHopUrl) ?? null;
  const ranUrls = new Set(hops.filter((h) => h.status === "ran" || h.status === "loaded").map((h) => h.url));
  const order = { loading: 0, declined: 1, skipped: 1, failed: 2, loaded: 3, ran: 4 } as const;
  const nested: MissionPeerHop[] = [];
  for (const h of hops) {
    if (h === first || h.caller === "LifeMission") continue;
    const callback = h.url === firstHopUrl || (h.status !== "ran" && h.status !== "loaded" && h.url !== "" && ranUrls.has(h.url)) || (h.url === "" && h.peer === firstHopName);
    if (callback) continue;
    const key = h.url || `declined:${h.peer}`;
    const prior = nested.findIndex((x) => (x.url || `declined:${x.peer}`) === key);
    if (prior >= 0) {
      if (order[h.status] > order[nested[prior].status]) nested[prior] = h;
      continue;
    }
    nested.push(h);
  }
  return { first, nested };
}

/** OAW task status from the browser result and the runtime's hops. */
export function oawTaskStatus(ok: boolean, hops: MissionPeerHop[], firstHopUrl: string, firstHopName: string, requestedInput = false): TaskResultStatus {
  if (!ok) return "failed";
  if (requestedInput) return "action_required";
  const { nested } = summarizeHops(hops, firstHopUrl, firstHopName);
  return nested.some((h) => h.status !== "ran") ? "completed_with_limitations" : "completed";
}
/** @deprecated name kept for callers written before A2A missions. */
export const taskResultStatus = oawTaskStatus;

/** How LifeMission invokes a planned task: browser OAW runtime, server A2A adapter, or not at all. */
export type ExecutionChannel = "browser-oaw" | "server-a2a";
export function executionChannel(t: PlannedTask): ExecutionChannel | null {
  const s = t.selected;
  if (!s || s.agentPass.decision === "denied" || s.executionState !== "EXECUTABLE_NOW") return null;
  if (s.protocol === "open-agentic-web" && s.networkUrl) return "browser-oaw";
  if (s.protocol === "a2a") return "server-a2a";
  return null;
}
export const isRunnableTask = (t: PlannedTask) => executionChannel(t) !== null;

function notRunnableReason(t: PlannedTask): string {
  if (!t.selected) return t.status === "blocked" ? "blocked by AgentPass" : "no executable agent found";
  if (t.selected.agentPass.decision === "denied") return "blocked by AgentPass";
  if (t.selected.executionState !== "EXECUTABLE_NOW") return "the selected agent is not executable right now";
  return `running ${PROTOCOL_LABEL[t.selected.protocol ?? ""] ?? "this kind of"} agent from a mission is not supported yet`;
}

const money = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
};

/**
 * What LifeMission sends the selected agent, for every protocol. It states the outcome, the task and the
 * user's constraints, keeps consequential steps with the user (prepare only), and lets a coordinator decide
 * which of ITS OWN partners or tools to use. It names no agent or peer, and adds nothing the user did not say.
 */
export function buildInvocationRequest(m: Pick<Mission, "goal" | "constraints" | "budget">, t: PlannedTask): string {
  const constraints = [
    m.constraints.location && `location: ${m.constraints.location}`,
    m.constraints.deadline && `timing: ${m.constraints.deadline}`,
    m.budget && `overall budget: ${money(m.budget.amount, m.budget.currency)}`,
  ].filter(Boolean);
  const lines = [
    `Goal: ${m.goal}.`,
    `Task: ${t.intent}. ${t.description}`.trim(),
    constraints.length ? `Constraints: ${constraints.join("; ")}.` : "",
    "Prepare options and a plan only. Do not book, hold, purchase, submit or commit anything; the user approves any such step separately.",
    "If you work with partner providers or specialist tools, ask the relevant ones what they offer for this task and summarize their answers.",
  ];
  return lines.filter(Boolean).join("\n").slice(0, 1500);
}

/**
 * Reads a stored result in the current shape. Results recorded before A2A missions (OAW-only fields at
 * the top level: hops, resultText, modelCalls, latencyMs, networkUrl…) are converted, not dropped.
 */
export function normalizeTaskResult(raw: MissionTaskResult | Record<string, unknown>, missionId = ""): MissionTaskResult {
  const r = raw as Record<string, unknown>;
  if (r.executionEvidence) return raw as MissionTaskResult;
  return {
    missionId,
    taskId: String(r.taskId ?? ""),
    agentId: String(r.agentId ?? ""),
    agentName: String(r.agentName ?? ""),
    protocol: "open-agentic-web",
    status: (r.status as TaskResultStatus) ?? "failed",
    result: (r.resultText as string | null) ?? null,
    error: (r.error as MissionTaskResult["error"]) ?? null,
    approvedByUser: r.approvedByUser === true,
    agentPassDecision: (r.agentPassDecision as AgentPassDecision) ?? "approval_required",
    executionId: String(r.executionId ?? ""),
    startedAt: String(r.startedAt ?? ""),
    completedAt: String(r.completedAt ?? ""),
    durationMs: Number(r.latencyMs ?? 0),
    limitations: [],
    pricing: "Pricing not published by provider",
    executionEvidence: {
      kind: "oaw",
      runtime: "official-oaw-browser-runtime",
      networkUrl: String(r.networkUrl ?? ""),
      modelMode: r.modelMode === "byok" ? "byok" : "runtime-mock",
      modelCalls: Number(r.modelCalls ?? 0),
      consent: (r.consent as OawExecutionEvidence["consent"]) ?? { allowed: 0, declined: 0 },
      hops: (r.hops as MissionPeerHop[]) ?? [],
      requestedInput: false,
    },
  };
}
export const missionResults = (m: { id?: string; results?: unknown[] }) => (m.results ?? []).map((r) => normalizeTaskResult(r as Record<string, unknown>, m.id ?? ""));

/**
 * Fail closed: a "completed" remote answer that asks for credentials (an API key, token, sign-in) did not
 * do the task. Narrow on purpose; it only ever downgrades a result, never upgrades one.
 */
export function asksForCredentials(text: string | null): boolean {
  if (!text) return false;
  const t = text.toLowerCase();
  const credential = /\b(api[ -]?key|access token|bearer|credentials?|authorization header|sign in|log in|login)\b/.test(t);
  const ask = /\b(provide|required|requires|need|needed|get a key|obtain|enter|supply|for full access)\b/.test(t);
  return credential && ask;
}

/** Limitations derived from a result's own evidence (and the credential gate above), never invented. */
export function resultLimitations(r: Pick<MissionTaskResult, "status" | "agentName" | "executionEvidence" | "error">): string[] {
  const out: string[] = [];
  const ev = r.executionEvidence;
  if (r.status === "action_required")
    out.push(
      ev.kind === "a2a"
        ? `${r.agentName} asked for credentials, more input or a consequential step instead of completing the task; LifeMission did not continue and nothing was booked or paid.`
        : `${r.agentName} asked for more information or a consequential step; LifeMission did not continue and nothing was booked or paid.`,
    );
  if (ev.kind === "oaw") {
    if (ev.modelMode === "runtime-mock") out.push(`${r.agentName} ran on the runtime's test model (no AI): its answer concatenates tool results.`);
    const { nested } = summarizeHops(ev.hops, ev.networkUrl, r.agentName);
    for (const h of nested) if (h.status !== "ran" && h.status !== "loaded") out.push(`${h.peer} was not consulted: ${hopReason(h)}.`);
  }
  if (r.status === "failed" && r.error) out.push(`${r.agentName}: ${r.error.message}`);
  return out;
}

const OK_STATUS = new Set<TaskResultStatus>(["completed", "completed_with_limitations", "action_required"]);

/** Mission status from the plan and the recorded results. Never FAILED just because an optional peer was runtime-limited. */
export function computeMissionStatus(m: Pick<Mission, "status" | "tasks"> & { id?: string; results?: unknown[] }): MissionStatus {
  const results = missionResults(m);
  if (m.status === "FAILED" && !results.length) return "FAILED";
  if (!results.length) return m.tasks.some((t) => t.status === "approval_required") ? "AWAITING_APPROVAL" : m.status === "PLANNING" ? "PLANNING" : "PLAN_READY";
  const runnable = m.tasks.filter(isRunnableTask);
  const byTask = new Map(results.map((r) => [r.taskId, r]));
  if (runnable.some((t) => !byTask.has(t.id))) return "AWAITING_APPROVAL";
  const ok = runnable.filter((t) => OK_STATUS.has(byTask.get(t.id)!.status));
  if (!ok.length) return "FAILED";
  const full = ok.length === runnable.length && runnable.every((t) => byTask.get(t.id)!.status === "completed") && runnable.length === m.tasks.length;
  return full ? "COMPLETED" : "COMPLETED_WITH_LIMITATIONS";
}

const KNOWN_PRICING = new Set(["free", "per-task", "subscription"]);

/**
 * Mission economics. The budget is the USER's (planner-extracted). Provider prices come only from
 * AgentMarket metadata; unknown prices stay unknown and block any "remaining authority" figure.
 * LifeMission makes no payments yet, so authorized and committed are 0.
 */
export function missionEconomics(m: Pick<Mission, "tasks" | "budget"> & { id?: string; results?: unknown[] }) {
  const rows: { agentName: string; label: string; known: boolean; via: string | null }[] = [];
  const seen = new Set<string>();
  for (const t of m.tasks) {
    const s = t.selected;
    if (!s || seen.has(s.agentName)) continue;
    seen.add(s.agentName);
    const p = s.pricingInfo ?? null;
    rows.push({ agentName: s.agentName, label: p ? pricingLabel(p) : s.pricing || "Pricing not published by provider", known: !!p && KNOWN_PRICING.has(p.type), via: null });
  }
  // Peer networks that actually ran publish no pricing in the OAW format: unknown, never estimated.
  for (const r of missionResults(m)) {
    const ev = r.executionEvidence;
    if (ev.kind !== "oaw") continue;
    for (const h of summarizeHops(ev.hops, ev.networkUrl, r.agentName).nested)
      if (h.status === "ran" && !seen.has(h.peer)) {
        seen.add(h.peer);
        rows.push({ agentName: h.peer, label: "Pricing not published by provider", known: false, via: r.agentName });
      }
  }
  const unknown = rows.filter((r) => !r.known);
  const committed = 0;
  const budget = m.budget ?? null;
  const remainingAuthority = budget && unknown.length === 0 ? budget.amount - committed : null;
  const budgetStatus: "no_budget" | "cannot_evaluate" | "within_known_costs" = !budget ? "no_budget" : unknown.length ? "cannot_evaluate" : "within_known_costs";
  return { budget, authorized: 0, knownCommittedCost: committed, rows, unknown, remainingAuthority, budgetStatus };
}

/** Whether the agent was actually reached (evidence, not the answer). */
function contacted(r: MissionTaskResult): boolean {
  const ev = r.executionEvidence;
  if (ev.kind === "a2a") return ev.httpStatus !== null;
  const first = summarizeHops(ev.hops, ev.networkUrl, r.agentName).first;
  return !!first && (first.status === "ran" || first.status === "loaded");
}

export function buildReceipt(m: Mission, createdAt: string): MissionReceipt {
  const results = missionResults(m);
  const byTask = new Map(results.map((r) => [r.taskId, r]));
  const contactedNames: string[] = [];
  const completed: string[] = [];
  const skipped: { name: string; reason: string }[] = [];
  const declined: string[] = [];
  const failed: { name: string; reason: string }[] = [];
  const limitations: string[] = [];
  let allowed = 0;
  let declinedCards = 0;
  let modelCalls = 0;
  const modelModes = new Set<"runtime-mock" | "byok">();
  for (const r of results) {
    if (contacted(r) && !contactedNames.includes(r.agentName)) contactedNames.push(r.agentName);
    if (r.status === "failed") failed.push({ name: r.agentName, reason: r.error?.message ?? "failed" });
    for (const l of r.limitations.length ? r.limitations : resultLimitations(r)) if (!limitations.includes(l)) limitations.push(l);
    const ev = r.executionEvidence;
    if (ev.kind !== "oaw") continue;
    allowed += ev.consent.allowed;
    declinedCards += ev.consent.declined;
    modelCalls += ev.modelCalls;
    modelModes.add(ev.modelMode);
    for (const h of summarizeHops(ev.hops, ev.networkUrl, r.agentName).nested) {
      if (h.status === "ran") completed.push(h.peer);
      else if (h.status === "skipped") skipped.push({ name: h.peer, reason: hopReason(h) });
      else if (h.status === "declined") declined.push(h.peer);
      else if (h.status === "failed") failed.push({ name: h.peer, reason: hopReason(h) });
    }
  }
  const tasksNotExecuted = m.tasks.filter((t) => !isRunnableTask(t)).map((t) => ({ taskId: t.id, intent: t.intent, reason: notRunnableReason(t) }));
  for (const t of tasksNotExecuted) limitations.push(`${t.intent}: ${t.reason}.`);
  const econ = missionEconomics(m);
  if (econ.unknown.length) limitations.push(`Pricing not published for ${econ.unknown.map((u) => u.agentName).join(", ")}; the budget cannot be fully evaluated.`);
  return {
    missionId: m.id,
    status: computeMissionStatus(m),
    goal: m.goal,
    tasks: m.tasks.map((t) => {
      const r = byTask.get(t.id);
      return { taskId: t.id, intent: t.intent, agentName: t.selected?.agentName ?? null, protocol: t.selected?.protocol ? PROTOCOL_LABEL[t.selected.protocol] ?? t.selected.protocol : null, status: r ? r.status : "not_executed", reason: r ? null : notRunnableReason(t) };
    }),
    agentsSelected: [...new Set(m.tasks.flatMap((t) => (t.selected ? [t.selected.agentName] : [])))],
    agentsContacted: contactedNames,
    peersCompleted: [...new Set(completed)],
    peersSkipped: skipped,
    peersDeclined: [...new Set(declined)],
    peersFailed: failed,
    protocolsUsed: [...new Set(results.filter(contacted).map((r) => PROTOCOL_LABEL[r.protocol]))],
    approvalsGranted: [...new Set(results.filter((r) => r.approvedByUser).map((r) => r.agentName))],
    consentCards: { allowed, declined: declinedCards },
    tasksNotExecuted,
    limitations,
    durationMs: results.reduce((a, r) => a + r.durationMs, 0),
    modelCalls,
    modelModes: [...modelModes],
    pricing: econ.rows.map(({ agentName, label, known }) => ({ agentName, label, known })),
    budget: m.budget,
    knownCommittedCost: econ.knownCommittedCost,
    createdAt,
  };
}
