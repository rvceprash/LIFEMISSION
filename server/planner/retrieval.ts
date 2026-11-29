import { EXTERNAL_UNSPECIFIED_PRICING, pricingLabel, type AgentCapability, type ExecutionReadinessInfo, type RegistryAgent } from "../../shared/agentify";
import type { MissionTaskSpec, PlannedAgentBadge, TaskDiscovery } from "../../shared/missions";
import { classifyExecution } from "../execution/readiness";

/**
 * STEP A of agent matching: a lexical candidate pool over the REAL registry (no vector DB).
 * STEP B: readiness filtering (EXECUTABLE_NOW only; credential-required, unsupported-protocol,
 * invalid, disabled and unavailable agents are excluded with a reason).
 * STEP C (semantic ranking) is done by the LLM over the compact representation built here.
 */

const STOP = new Set(
  "a an and are as at be by can for from help how i in into is it me my of on or our that the their them this to use useful using we with you your".split(" "),
);
/** Light stemming so "researching"/"research", "companies"/"company", "bots"/"bot" meet. */
export function stem(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith("ing") && w.length > 5) return w.slice(0, -3);
  if (w.endsWith("ed") && w.length > 4) return w.slice(0, -2);
  if (w.endsWith("es") && w.length > 4 && /(s|x|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}
export const tokenize = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);

export interface CandidateAgent {
  agent: RegistryAgent;
  readiness: ExecutionReadinessInfo;
  /** Capabilities that can be invoked now (what the ranker may choose from). */
  executableCaps: AgentCapability[];
  tokens: Map<string, number>;
  usable: boolean;
  exclusion: string | null;
}

/** Field-weighted bag of words for one registry record. */
function docTokens(a: RegistryAgent): Map<string, number> {
  const m = new Map<string, number>();
  const add = (text: string | null | undefined, w: number) => {
    for (const t of tokenize(text ?? "")) m.set(t, (m.get(t) ?? 0) + w);
  };
  add(a.name, 3);
  add(a.description, 1);
  add(a.providerName, 1);
  for (const c of a.capabilities) {
    add(c.name, 2);
    add(c.id.split(".").slice(2).join(" "), 2);
    add(c.description, 1);
  }
  for (const s of a.externalCard?.skills ?? []) add(`${s.id} ${s.name} ${s.description}`, 1);
  return m;
}

/** Human-readable exclusion category (grouped in the plan's discovery summary). */
export function exclusionReason(r: ExecutionReadinessInfo): string {
  const why = r.reasons.join(" ");
  if (r.state === "UNAVAILABLE") return /disabled/i.test(why) ? "Source disabled" : "Unavailable or failed its last check";
  if (r.state === "DISCOVERY_ONLY") return "Discovery only (no invocation mechanism)";
  if (r.protocol === "mcp") return "MCP agent (adapter not implemented)";
  if (/authenticat|credential/i.test(why)) return "Requires credentials LifeMission cannot provide";
  if (/version/i.test(why)) return "Protocol version not declared or unsupported";
  return "Protocol binding not supported";
}

export function buildCandidates(agents: RegistryAgent[], disabledSources: Set<string>, opts: { requireHttps?: boolean } = {}): CandidateAgent[] {
  return agents
    .filter((a) => a.status === "PUBLISHED")
    .map((agent) => {
      const readiness = classifyExecution(agent, disabledSources, opts);
      const executableCaps = agent.capabilities.filter((c) => c.executable);
      const usable = readiness.state === "EXECUTABLE_NOW" && executableCaps.length > 0;
      return {
        agent,
        readiness,
        executableCaps,
        tokens: docTokens(agent),
        usable,
        exclusion: usable ? null : readiness.state === "EXECUTABLE_NOW" ? "No executable capability" : exclusionReason(readiness),
      };
    });
}

export function queryTokens(task: MissionTaskSpec): string[] {
  const parts = [...task.searchTerms, task.intent, task.description, ...task.requiredCapabilities.map((c) => c.replace(/[._-]/g, " ")), ...task.optionalCapabilities.map((c) => c.replace(/[._-]/g, " "))];
  return [...new Set(parts.flatMap(tokenize))];
}

/** IDF-weighted overlap score of a task against every candidate. */
export function lexicalScores(task: MissionTaskSpec, candidates: CandidateAgent[]): Map<string, number> {
  const q = queryTokens(task);
  const n = candidates.length || 1;
  const df = new Map<string, number>();
  for (const t of q) df.set(t, candidates.filter((c) => c.tokens.has(t)).length);
  const out = new Map<string, number>();
  for (const c of candidates) {
    let s = 0;
    for (const t of q) {
      const tf = c.tokens.get(t);
      if (!tf) continue;
      s += Math.log(1 + n / (df.get(t) ?? 1)) * Math.min(tf, 4);
    }
    out.set(c.agent.id, s);
  }
  return out;
}

export const POOL_SIZE = 10;

/**
 * Candidate pool for one task: usable agents with the best lexical scores, topped up with other
 * usable agents (score 0) so the semantic ranker can still find matches that share no keyword.
 */
export function taskPool(task: MissionTaskSpec, candidates: CandidateAgent[], size = POOL_SIZE): { pool: CandidateAgent[]; discovery: TaskDiscovery } {
  const scores = lexicalScores(task, candidates);
  const matched = candidates.filter((c) => (scores.get(c.agent.id) ?? 0) > 0);
  const excluded = new Map<string, number>();
  for (const c of matched) if (!c.usable) excluded.set(c.exclusion!, (excluded.get(c.exclusion!) ?? 0) + 1);
  const usable = candidates.filter((c) => c.usable).sort((a, b) => (scores.get(b.agent.id) ?? 0) - (scores.get(a.agent.id) ?? 0) || a.agent.name.localeCompare(b.agent.name));
  const pool = usable.slice(0, size);
  return {
    pool,
    discovery: {
      matched: matched.length,
      candidatePool: pool.length,
      excluded: [...excluded.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    },
  };
}

const cut = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function sourcesOf(a: RegistryAgent): string[] {
  const s = new Set<string>();
  for (const p of a.protocols ?? []) s.add(p);
  if (a.oaw) s.add("open-agentic-web");
  if (a.externalCard) s.add(a.externalCard.protocol);
  if (a.registration?.nanda) s.add("nanda");
  for (const m of a.registrySources ?? []) if (m.sourceType === "nanda-registry") s.add("nanda");
  if (a.source !== "external") s.add("lifemission-native");
  return [...s];
}

export function badgesOf(a: RegistryAgent, executable: boolean, approval: boolean): PlannedAgentBadge[] {
  const src = sourcesOf(a);
  const b: PlannedAgentBadge[] = [];
  if (src.includes("a2a")) b.push("a2a");
  if (src.includes("open-agentic-web")) b.push("open-agentic-web");
  if (src.includes("nanda")) b.push("nanda");
  if (src.includes("lifemission-native")) b.push("lifemission-native");
  if (a.verificationStatus === "VERIFIED") b.push("verified");
  else if (a.verificationStatus === "PARTIALLY_VERIFIED") b.push("partially-verified");
  if (executable) b.push("executable");
  if (approval) b.push("approval-required");
  return b;
}

/** Compact, untrusted-text-bounded representation handed to the ranker. */
export function compactCandidate(c: CandidateAgent) {
  const a = c.agent;
  return {
    agentId: a.id,
    name: cut(a.name, 80),
    provider: cut(a.providerName, 60),
    description: cut(a.description, 300),
    protocol: c.readiness.protocol,
    sources: sourcesOf(a),
    verification: a.verificationStatus,
    executionReadiness: c.readiness.state,
    pricing: pricingLabel(a.pricing ?? (a.source === "external" ? EXTERNAL_UNSPECIFIED_PRICING : null)),
    capabilities: c.executableCaps.slice(0, 8).map((cap) => ({ capabilityId: cap.id, name: cut(cap.name, 80), description: cut(cap.description, 200), mode: cap.mode })),
  };
}
