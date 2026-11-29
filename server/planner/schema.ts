import type { MissionDecomposition, MissionTaskSpec, TaskEffect } from "../../shared/missions";

/**
 * JSON Schemas sent to the provider (structured output) and the server-side validators that are the
 * real gate: provider-side schema enforcement is a convenience, never trusted.
 * Schemas stay within the subset both Anthropic and OpenAI strict mode accept (all properties
 * required, additionalProperties false, nullable via type arrays, no numeric/array bounds).
 */

const str = { type: "string" } as const;
const strArr = { type: "array", items: str } as const;
const nullableStr = { type: ["string", "null"] } as const;

export const DECOMPOSITION_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["goal", "summary", "tasks", "constraints", "budget"],
  properties: {
    goal: str,
    summary: str,
    tasks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "intent", "description", "searchTerms", "effect", "requiredCapabilities", "optionalCapabilities"],
        properties: {
          id: str,
          intent: str,
          description: str,
          searchTerms: strArr,
          effect: { type: "string", enum: ["read", "action", "transaction"] },
          requiredCapabilities: strArr,
          optionalCapabilities: strArr,
        },
      },
    },
    constraints: {
      type: "object",
      additionalProperties: false,
      required: ["location", "deadline"],
      properties: { location: nullableStr, deadline: nullableStr },
    },
    budget: {
      type: "object",
      additionalProperties: false,
      required: ["amount", "currency"],
      properties: { amount: { type: ["number", "null"] }, currency: nullableStr },
    },
  },
};

export const RANKING_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["rankings"],
  properties: {
    rankings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["taskId", "candidates", "selectedAgentId"],
        properties: {
          taskId: str,
          candidates: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["agentId", "capabilityId", "score", "reason", "matchedSkills"],
              properties: { agentId: str, capabilityId: str, score: { type: "number" }, reason: str, matchedSkills: strArr },
            },
          },
          selectedAgentId: nullableStr,
        },
      },
    },
  },
};

export type Validation<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const strList = (v: unknown, maxItems: number, maxLen: number) =>
  Array.isArray(v) ? [...new Set(v.map((x) => clean(x, maxLen)).filter(Boolean))].slice(0, maxItems) : null;

export const MAX_TASKS = 6;

/** Parses JSON text; tolerates a ```json fence (some providers add one) but nothing else. */
export function parseJson(text: string): Validation<unknown> {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return { ok: true, value: JSON.parse(t) };
  } catch {
    return { ok: false, errors: ["Response is not valid JSON."] };
  }
}

export function validateDecomposition(raw: unknown): Validation<MissionDecomposition> {
  const errors: string[] = [];
  if (!isObj(raw)) return { ok: false, errors: ["Top-level value must be an object."] };
  const goal = clean(raw.goal, 300);
  const summary = clean(raw.summary, 600);
  if (!goal) errors.push("goal is required.");
  if (!Array.isArray(raw.tasks) || raw.tasks.length === 0) errors.push("tasks must be a non-empty array.");
  else if (raw.tasks.length > MAX_TASKS) errors.push(`At most ${MAX_TASKS} tasks are allowed.`);
  const tasks: MissionTaskSpec[] = [];
  for (const [i, t] of (Array.isArray(raw.tasks) ? raw.tasks.slice(0, MAX_TASKS) : []).entries()) {
    const at = `tasks[${i}]`;
    if (!isObj(t)) {
      errors.push(`${at} must be an object.`);
      continue;
    }
    const intent = clean(t.intent, 120);
    const description = clean(t.description, 500);
    const searchTerms = strList(t.searchTerms, 12, 40);
    const effect = t.effect;
    if (!intent) errors.push(`${at}.intent is required.`);
    if (!description) errors.push(`${at}.description is required.`);
    if (!searchTerms || searchTerms.length === 0) errors.push(`${at}.searchTerms must be a non-empty string array.`);
    if (effect !== "read" && effect !== "action" && effect !== "transaction") errors.push(`${at}.effect must be read, action or transaction.`);
    const req = strList(t.requiredCapabilities, 10, 80);
    const opt = strList(t.optionalCapabilities, 10, 80);
    if (!req) errors.push(`${at}.requiredCapabilities must be a string array.`);
    if (!opt) errors.push(`${at}.optionalCapabilities must be a string array.`);
    // Task ids are re-assigned server-side so they are unique and predictable.
    tasks.push({ id: `task_${i + 1}`, intent, description, searchTerms: searchTerms ?? [], effect: effect as TaskEffect, requiredCapabilities: req ?? [], optionalCapabilities: opt ?? [] });
  }
  const c = isObj(raw.constraints) ? raw.constraints : null;
  if (!c) errors.push("constraints must be an object.");
  const b = raw.budget;
  let budget: MissionDecomposition["budget"] = null;
  if (b !== null && b !== undefined) {
    if (!isObj(b)) errors.push("budget must be an object or null.");
    else if (b.amount !== null && b.amount !== undefined) {
      const amount = b.amount;
      const currency = clean(b.currency, 3).toUpperCase();
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > 1e9) errors.push("budget.amount must be a positive number.");
      else budget = { amount: Math.round(amount * 100) / 100, currency: /^[A-Z]{3}$/.test(currency) ? currency : "USD" };
    }
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      goal,
      summary,
      tasks,
      constraints: { location: clean(c?.location, 120) || null, deadline: clean(c?.deadline, 120) || null },
      budget,
    },
  };
}

export interface RankedCandidateRaw {
  agentId: string;
  capabilityId: string;
  score: number;
  reason: string;
  matchedSkills: string[];
}
export interface TaskRanking {
  taskId: string;
  candidates: RankedCandidateRaw[];
  selectedAgentId: string | null;
}

/**
 * Validates the ranking against the server-supplied candidate pools. Any agent id that was not in
 * the task's pool (an invented or cross-task id) makes the response invalid.
 */
/** Result of checking an LLM ranking against each task's IMMUTABLE AgentMarket candidate set. */
export interface RankingFilter {
  /** Per task: only candidates whose agentId is in THAT task's pool (best first). */
  rankings: Map<string, TaskRanking>;
  /** Per task: agentIds the model returned that were not in that task's pool (discarded). */
  rejected: Map<string, string[]>;
  /** Per task: every agentId the model returned, valid or not (diagnostics). */
  returned: Map<string, string[]>;
  /** Tasks the model returned no usable ranking structure for. */
  missing: string[];
  /** Structural problems (not about ids): wrong shapes, unknown/duplicate tasks, bad scores. */
  problems: string[];
}

/**
 * Filters (never widens) an LLM ranking: an agentId is kept ONLY if it is in the candidate set that
 * AgentMarket supplied for that same task. Everything else is discarded and reported. No id outside the
 * pools can come out of this function.
 */
export function filterRanking(raw: unknown, pools: Map<string, Set<string>>): RankingFilter {
  const f: RankingFilter = { rankings: new Map(), rejected: new Map(), returned: new Map(), missing: [], problems: [] };
  if (!isObj(raw) || !Array.isArray(raw.rankings)) {
    f.problems.push("rankings must be an array.");
    f.missing = [...pools.keys()];
    return f;
  }
  for (const [i, r] of raw.rankings.entries()) {
    const at = `rankings[${i}]`;
    if (!isObj(r)) {
      f.problems.push(`${at} must be an object.`);
      continue;
    }
    const taskId = clean(r.taskId, 40);
    const pool = pools.get(taskId);
    if (!pool) {
      f.problems.push(`${at}.taskId "${taskId}" is not a task of this mission.`);
      continue;
    }
    if (f.rankings.has(taskId)) {
      f.problems.push(`${at}: duplicate ranking for ${taskId} (ignored).`);
      continue;
    }
    if (!Array.isArray(r.candidates)) {
      f.problems.push(`${at}.candidates must be an array.`);
      continue;
    }
    const seen = new Set<string>();
    const candidates: RankedCandidateRaw[] = [];
    const returned: string[] = [];
    const rejected: string[] = [];
    for (const [j, c] of r.candidates.entries()) {
      if (!isObj(c)) {
        f.problems.push(`${at}.candidates[${j}] must be an object.`);
        continue;
      }
      const agentId = clean(c.agentId, 100);
      returned.push(agentId);
      if (!pool.has(agentId)) {
        rejected.push(agentId);
        continue;
      }
      if (seen.has(agentId)) continue;
      const score = typeof c.score === "number" && Number.isFinite(c.score) ? Math.min(1, Math.max(0, c.score)) : NaN;
      if (Number.isNaN(score)) {
        f.problems.push(`${at}.candidates[${j}].score must be a number between 0 and 1 (candidate ignored).`);
        continue;
      }
      seen.add(agentId);
      candidates.push({ agentId, capabilityId: clean(c.capabilityId, 200), score, reason: clean(c.reason, 300), matchedSkills: strList(c.matchedSkills, 8, 80) ?? [] });
    }
    const sel = r.selectedAgentId === null || r.selectedAgentId === undefined ? null : clean(r.selectedAgentId, 100);
    if (sel && !pool.has(sel) && !rejected.includes(sel)) rejected.push(sel);
    f.returned.set(taskId, returned);
    if (rejected.length) f.rejected.set(taskId, rejected);
    f.rankings.set(taskId, { taskId, candidates: candidates.sort((a, b) => b.score - a.score), selectedAgentId: sel && pool.has(sel) ? sel : null });
  }
  for (const id of pools.keys()) if (!f.rankings.has(id)) f.missing.push(id);
  return f;
}

/** Strict form (all-or-nothing), kept for callers that need it: any rejected id or problem is an error. */
export function validateRanking(raw: unknown, pools: Map<string, Set<string>>): Validation<TaskRanking[]> {
  const f = filterRanking(raw, pools);
  const errors = [
    ...f.problems,
    ...[...f.rejected.entries()].flatMap(([t, ids]) => ids.map((id) => `agentId "${id}" was not in the candidate list for ${t}.`)),
    ...f.missing.map((t) => `Missing ranking for ${t}.`),
  ];
  return errors.length ? { ok: false, errors } : { ok: true, value: [...f.rankings.values()] };
}
