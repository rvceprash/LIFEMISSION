import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { IncomingMessage, Server } from "node:http";
import { createApp } from "../app";
import { createMemoryStore } from "../store/memoryStore";
import { html, startServer, testFetchOptions, type Handler } from "../test/helpers";
import type { JsonRequest, LlmClient } from "./llm";
import { buildCandidates, taskPool } from "./retrieval";
import { validateDecomposition, validateRanking } from "./schema";
import type { Mission, MissionTaskSpec } from "../../shared/missions";

/**
 * LifeMission Planner v1 through the real app: NANDA source sync + CONTINUITY import populate the
 * registry exactly as in production; the LLM is a scripted fake (provider boundary), everything else
 * (retrieval, readiness, validation, selection policy, AgentPass, persistence, activity) is real.
 */
const FIX = fileURLToPath(new URL("../test/fixtures/continuity/", import.meta.url));
const read = (f: string) => readFileSync(FIX + f, "utf8");
const A2A = "application/a2a-agent-card+json";

let site: Awaited<ReturnType<typeof startServer>>;
const P = () => `http://pub.test:${site.port}`;
const N = () => `http://nanda.test:${site.port}`;
/** Remote A2A invocations (POST) per agent: planning must never cause one. */
const posts: Record<string, number> = {};
/** The text LifeMission sent each A2A agent (tests only). */
const sentText: Record<string, string> = {};
/** When set, A2A endpoints answer with this text (tests only). */
let routesOverride: string | null = null;

const readBody = (req: IncomingMessage) => new Promise<string>((r) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => r(b));
});
const a2aEndpoint = (name: string): Handler => async (req, res) => {
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.end();
  }
  posts[name] = (posts[name] ?? 0) + 1;
  const body = JSON.parse(await readBody(req));
  sentText[name] = JSON.stringify(body.params?.message?.parts ?? body.params?.message?.content ?? body.params ?? "");
  res.setHeader("content-type", "application/json");
    const text = routesOverride ?? "ok";
  // Answer in the protocol version the request used (A2A 0.3 "message/send" vs 1.0 "SendMessage").
  const result = body.method === "message/send" ? { kind: "message", messageId: "m", role: "agent", parts: [{ kind: "text", text }] } : { message: { messageId: "m", role: "ROLE_AGENT", parts: [{ text }] } };
  res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
};

const card = (slug: string, name: string, description: string, skills: { id: string; name: string; description: string }[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    name, description, version: "1.0.0", capabilities: {}, defaultInputModes: ["text/plain"], defaultOutputModes: ["text/plain"], skills,
    supportedInterfaces: [{ url: `${P()}/${slug}/a2a`, protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
    ...extra,
  });

const cards: Record<string, () => string> = {
  botmatch: () => card("botmatch", "Bot Matchmaker", "Matches people with the right AI bots and agents for a job.", [{ id: "find_bots", name: "Find bots for a job", description: "Discover and rank AI agents and bots that can do a given job, such as web research." }]),
  weather: () => card("weather", "Weather Now", "Current weather and forecasts.", [{ id: "forecast", name: "Forecast", description: "Weather forecast for a city." }]),
  research: () =>
    JSON.stringify({ name: "Fodda Research Agent", description: "Researches companies and markets on the web.", version: "1", protocolVersion: "0.3.0", preferredTransport: "JSONRPC", url: `${P()}/research/a2a`, defaultInputModes: ["text/plain"], skills: [{ id: "company_research", name: "Company research", description: "Research companies building a technology." }] }),
  // Strong lexical match, but needs credentials LifeMission cannot provide.
  directory: () => card("directory", "Agent Directory Pro", "Discover AI agents and bots for any job.", [{ id: "discover_agents", name: "Discover agents", description: "Find AI agents for web research." }], { securitySchemes: { bearer: { type: "http", scheme: "bearer" } }, securityRequirements: [{ bearer: [] }] }),
  // Strong lexical match, but the protocol version is not declared (never guessed).
  scout: () => card("scout", "Agent Scout", "Find bots and AI agents.", [{ id: "scout", name: "Scout agents", description: "Discover agents." }], { supportedInterfaces: [{ url: `${P()}/scout/a2a`, protocolBinding: "JSONRPC" }] }),
};
const entry = (id: string) => ({ identifier: `urn:air:pub.test:agent:${id}`, displayName: id, type: A2A, url: `${P()}/cards/${id}.json`, tags: [], publisher: { identifier: "pub.test", displayName: "Pub", identityType: "dns" }, extensions: { "org.projectnanda": { status: "active", domainVerified: true } } });

beforeAll(async () => {
  const routes: Record<string, Handler> = {
    "/api/v1/index": (_q, r) => {
      const list = Object.keys(cards).map(entry);
      r.setHeader("content-type", "application/json");
      r.setHeader("x-total-count", String(list.length));
      r.end(JSON.stringify(list));
    },
  };
  for (const k of Object.keys(cards)) {
    routes[`/cards/${k}.json`] = (_q, r) => {
      r.setHeader("content-type", A2A);
      r.end(cards[k]());
    };
    routes[`/${k}/a2a`] = a2aEndpoint(k);
  }
  const C = "/continuity-agentic-web/";
  routes[C] = (_q, r) => {
    r.setHeader("content-type", "text/html");
    r.end(html("<h1>CONTINUITY</h1>"));
  };
  for (const f of ["agent-manifest.json", "continuity_coordinator.network.json", "links.json", "bridge/agent-manifest.json"]) routes[C + f] = (_q, r) => {
    r.setHeader("content-type", "application/json");
    r.end(read(f));
  };
  routes[`${C}site-actions.js`] = (_q, r) => {
    r.setHeader("content-type", "application/javascript");
    r.end(read("site-actions.js"));
  };
  routes[`${C}bridge/action-bridge.html`] = (_q, r) => {
    r.setHeader("content-type", "text/html");
    r.end(read("bridge/action-bridge.html"));
  };
  site = await startServer(routes);
});
afterAll(async () => {
  await site.close();
  await new Promise<void>((r) => api.close(() => r()));
});

// ---------- Scripted LLM (the provider boundary) ----------
/**
 * The ranking prompt gives each task ONLY its own candidates. For the scripted rankers below we expose the
 * same data as before: each task's candidateAgentIds (from its own list) and a lookup of candidate metadata.
 */
function rankInput(prompt: string): RankInput {
  const p = JSON.parse(prompt.split("\n\nYour previous ranking")[0]) as { goal: string; tasks: { taskId: string; candidates: RankInput["candidates"] }[] };
  const all = new Map(p.tasks.flatMap((t) => t.candidates).map((c) => [c.agentId, c]));
  return { goal: p.goal, tasks: p.tasks.map((t) => ({ taskId: t.taskId, candidateAgentIds: t.candidates.map((c) => c.agentId) })), candidates: [...all.values()] };
}
interface RankInput {
  goal: string;
  tasks: { taskId: string; candidateAgentIds: string[] }[];
  candidates: { agentId: string; name: string; capabilities: { capabilityId: string; name: string }[] }[];
}
type Script = { decompose: (n: number) => string; rank: (input: RankInput, n: number) => string };
const calls: JsonRequest[] = [];
let script: Script;
const fakeLlm: LlmClient = {
  provider: "fake",
  model: "scripted",
  async generateJson(req) {
    calls.push(req);
    const n = calls.filter((c) => c.schemaName === req.schemaName).length;
    if (req.schemaName === "mission_plan") return script.decompose(n);
    return script.rank(rankInput(req.prompt), n);
  },
};

const task = (over: Partial<MissionTaskSpec> = {}) => ({ id: "t", intent: "Discover AI agents", description: "Find AI agents and bots that can research the web.", searchTerms: ["discover", "bots", "agent matching", "web research"], effect: "read", requiredCapabilities: ["agents.discovery"], optionalCapabilities: [], ...over });
const decomposition = (tasks = [task()]) => JSON.stringify({ goal: "Discover useful AI agents for web research", summary: "Find and rank agents.", tasks, constraints: { location: null, deadline: null }, budget: { amount: null, currency: null } });

/** Ranks every candidate by name using a score table (unknown names score 0.1). */
const rankByName = (scores: Record<string, number>) => (input: RankInput) =>
  JSON.stringify({
    rankings: input.tasks.map((t) => {
      const cands = t.candidateAgentIds
        .map((id) => input.candidates.find((c) => c.agentId === id)!)
        .map((c) => ({ agentId: c.agentId, capabilityId: (c.capabilities.find((x) => !x.capabilityId.endsWith(".agent")) ?? c.capabilities[0]).capabilityId, score: scores[c.name] ?? 0.1, reason: `${c.name} capability metadata.`, matchedSkills: [c.capabilities[c.capabilities.length - 1].name] }))
        .sort((a, b) => b.score - a.score);
      return { taskId: t.taskId, candidates: cands.slice(0, 5), selectedAgentId: cands[0] && cands[0].score >= 0.5 ? cands[0].agentId : null };
    }),
  });

// ---------- App ----------
let api: Server;
let base: string;
let store: ReturnType<typeof createMemoryStore>;
const mkApp = (over: Record<string, unknown> = {}) =>
  createApp({
    store,
    verifyToken: async (t) => ({ uid: t === "token-bob" ? "bob" : "alice" }),
    publicBaseUrl: "http://localhost:5173",
    fetchOptions: { ...testFetchOptions(site.port, { "pub.test": "127.0.0.1", "nanda.test": "127.0.0.1" }), timeoutMs: 1500 },
    maxExtraPages: 0,
    analyzeRateLimit: 1000,
    requireHttps: false,
    llm: fakeLlm,
    ...over,
  });
const restart = async (over: Record<string, unknown> = {}) => {
  if (api) await new Promise<void>((r) => api.close(() => r()));
  api = mkApp(over).listen(0);
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; json: any }> => {
  const r = await fetch(`${base}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { Authorization: `Bearer ${opts.token ?? "token-alice"}`, ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: r.status, json: await r.json() };
};
const plan = (request: string) => call("/api/missions", { body: { request } });
const byName = async (name: string) => (await store.agents.listAll(200)).find((a) => a.name === name)!;

async function seedRegistry() {
  await call("/api/agent-sources", { body: { name: "NANDA", sourceUrl: N(), sourceType: "nanda-registry" } });
  const d = (await call("/api/agentify/analyze", { body: { url: `${P()}/continuity-agentic-web/` } })).json.draft;
  await call(`/api/agentify/drafts/${d.id}`, { method: "PATCH", body: { reviewed: true } });
  await call(`/api/agentify/drafts/${d.id}/publish`, { body: {} });
}

beforeEach(async () => {
  store = createMemoryStore();
  calls.length = 0;
  script = { decompose: () => decomposition(), rank: rankByName({ "Bot Matchmaker": 0.93, "Fodda Research Agent": 0.55, "Weather Now": 0.05 }) };
  await restart();
  await seedRegistry();
  for (const k of Object.keys(posts)) delete posts[k];
});

describe("A/B. mission decomposition", () => {
  it("A: a valid decomposition is validated and normalized server-side", () => {
    const v = validateDecomposition(JSON.parse(decomposition([task({ id: "x" }), task({ id: "x", intent: "Second" })])));
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.value.tasks.map((t) => t.id)).toEqual(["task_1", "task_2"]); // ids re-assigned, unique
    expect(validateDecomposition({ goal: "g", summary: "", tasks: [task({ effect: "delete-everything" as never })], constraints: {}, budget: null }).ok).toBe(false);
    expect(validateDecomposition({ goal: "g", tasks: [], constraints: {}, budget: null }).ok).toBe(false);
  });

  it("A: planning a mission returns the structured plan", async () => {
    const r = await plan("Find agents that can help me discover useful AI agents for researching the web.");
    expect(r.status).toBe(200);
    expect(r.json.mission).toMatchObject({ goal: "Discover useful AI agents for web research", tasks: [{ id: "task_1", effect: "read" }], planner: { provider: "fake", model: "scripted" } });
    expect(r.json.mission.ownerUid).toBeUndefined();
  });

  it("B: a malformed response is repaired once", async () => {
    script.decompose = (n) => (n === 1 ? "{ not json" : decomposition());
    const r = await plan("Find agents for web research");
    expect(r.status).toBe(200);
    expect(calls.filter((c) => c.schemaName === "mission_plan")).toHaveLength(2);
    expect(calls[1].prompt).toMatch(/rejected by the server validator/);
  });

  it("B: a response that stays malformed fails clearly and the mission is recorded as FAILED", async () => {
    script.decompose = () => JSON.stringify({ goal: "", tasks: "nope" });
    const r = await plan("Find agents for web research");
    expect(r.status).toBe(422);
    expect(r.json.code).toBe("PLANNER_INVALID_OUTPUT");
    const m = (await store.missions.get(r.json.missionId))!;
    expect(m).toMatchObject({ status: "FAILED", error: { code: "PLANNER_INVALID_OUTPUT" } });
    expect(calls.filter((c) => c.schemaName === "agent_ranking")).toHaveLength(0);
  });

  it("returns 503 when no LLM provider is configured", async () => {
    await restart({ llm: null });
    const r = await plan("Find agents for web research");
    expect(r.status).toBe(503);
    expect(r.json.code).toBe("PLANNER_NOT_CONFIGURED");
  });
});

describe("C/F/G. candidate retrieval from the registry", () => {
  it("C: lexical pool over the real registry records, with readiness filtering and exclusion reasons", async () => {
    const candidates = buildCandidates(await store.agents.listAll(200), new Set(), { requireHttps: false });
    const { pool, discovery } = taskPool(task() as MissionTaskSpec, candidates);
    expect(pool[0].agent.name).toBe("Bot Matchmaker");
    const names = pool.map((c) => c.agent.name);
    // F: undeclared-version agent excluded; G: credential-required agent excluded.
    expect(names).not.toContain("Agent Scout");
    expect(names).not.toContain("Agent Directory Pro");
    expect(discovery.excluded).toEqual(expect.arrayContaining([
      { reason: "Requires credentials LifeMission cannot provide", count: 1 },
      { reason: "Protocol version not declared or unsupported", count: 1 },
    ]));
    expect(pool.every((c) => c.readiness.state === "EXECUTABLE_NOW")).toBe(true);
  });

  it("F/G: excluded agents are never offered to the LLM ranker", async () => {
    await plan("Find agents that can help me discover useful AI agents for researching the web.");
    const prompt = rankInput(calls.find((c) => c.schemaName === "agent_ranking")!.prompt);
    const offered = prompt.candidates.map((c) => c.name);
    expect(offered).toContain("Bot Matchmaker");
    expect(offered).not.toContain("Agent Directory Pro");
    expect(offered).not.toContain("Agent Scout");
    // Compact representation only: no card URLs, endpoints or raw records.
    expect(JSON.stringify(prompt)).not.toMatch(/a2a"?:\/\/|\/cards\/|endpoint/);
  });
});

describe("D/E/H/I/J. ranking, selection and AgentPass", () => {
  it("D/I: the semantic ranking selects the best-fitting A2A agent, keeps alternatives, and sorts weak fits out", async () => {
    const m = (await plan("Find agents that can help me discover useful AI agents for researching the web.")).json.mission as Mission;
    const t = m.tasks[0];
    expect(t.selected).toMatchObject({ agentName: "Bot Matchmaker", protocol: "a2a", executionState: "EXECUTABLE_NOW", score: 0.93, capabilityName: "Find bots for a job" });
    expect(t.selected!.badges).toEqual(expect.arrayContaining(["a2a", "nanda", "executable", "approval-required"]));
    expect(t.alternatives.map((a) => a.agentName)).toEqual(["Fodda Research Agent"]); // Weather Now (0.05) is not an alternative
    expect(m.selectedAgents).toEqual([expect.objectContaining({ agentName: "Bot Matchmaker", taskIds: ["task_1"] })]);
  });

  it("D: no weak pick — below the minimum fit a task stays unassigned", async () => {
    script.rank = rankByName({ "Bot Matchmaker": 0.3, "Fodda Research Agent": 0.2 });
    const m = (await plan("Find agents for web research")).json.mission as Mission;
    expect(m.tasks[0]).toMatchObject({ status: "unassigned", selected: null });
    expect(m.status).toBe("PLAN_READY");
  });

  it("E: an invented agent id is rejected on both attempts; the task falls back to its ORIGINAL candidates, never the invented id", async () => {
    const bogus = (input: RankInput) => JSON.stringify({ rankings: input.tasks.map((t) => ({ taskId: t.taskId, candidates: [{ agentId: "a2a-0000000000000000", capabilityId: "x", score: 0.99, reason: "made up", matchedSkills: [] }], selectedAgentId: "a2a-0000000000000000" })) });
    script.rank = bogus;
    const r = await plan("Find agents for web research");
    expect(r.status).toBe(200);
    expect(calls.filter((c) => c.schemaName === "agent_ranking")).toHaveLength(2);
    const m = r.json.mission as Mission;
    expect(JSON.stringify([m.tasks, m.selectedAgents])).not.toContain("a2a-0000000000000000");
    expect(m.planner!.warnings!.join(" ")).toMatch(/discarded 1 agent id not in that task's AgentMarket candidates \(a2a-0000000000000000\)/);
    expect(m.tasks[0].selected?.rankingSource).toBe("deterministic-fallback");
    // Validator unit check: a real agent id from ANOTHER task's pool is rejected too.
    expect(validateRanking({ rankings: [{ taskId: "task_1", candidates: [{ agentId: "b", capabilityId: "", score: 1, reason: "", matchedSkills: [] }], selectedAgentId: "b" }] }, new Map([["task_1", new Set(["a"])]])).ok).toBe(false);
  });

  it("E: an invented id followed by a valid ranking is repaired", async () => {
    const good = rankByName({ "Bot Matchmaker": 0.9 });
    script.rank = (input, n) => (n === 1 ? JSON.stringify({ rankings: input.tasks.map((t) => ({ taskId: t.taskId, candidates: [], selectedAgentId: "made-up" })) }) : good(input));
    const m = (await plan("Find agents for web research")).json.mission as Mission;
    expect(m.tasks[0].selected?.agentName).toBe("Bot Matchmaker");
  });

  it("H: an AgentPass-blocked candidate is never treated as executable or selected", async () => {
    const bot = await byName("Bot Matchmaker");
    // A registry record whose skill commits money: AgentPass denies it without a mandate amount.
    await store.agents.patch(bot.id, { capabilities: bot.capabilities.map((c) => ({ ...c, mode: "transaction" as const })) });
    const m = (await plan("Find agents for web research")).json.mission as Mission;
    const t = m.tasks[0];
    expect(t.selected?.agentName).toBe("Fodda Research Agent"); // next eligible candidate
    expect(t.alternatives.map((a) => a.agentName)).not.toContain("Bot Matchmaker");
    script.rank = rankByName({ "Bot Matchmaker": 0.95 });
    const only = (await plan("Find agents for web research")).json.mission as Mission;
    expect(only.tasks[0]).toMatchObject({ status: "blocked", selected: null });
    expect(only.tasks[0].note).toMatch(/AgentPass blocked/);
  });

  it("J: the same planner selects an Open Agentic Web agent (CONTINUITY) when it fits", async () => {
    script.decompose = () => decomposition([task({ intent: "Coordinate a change", description: "Coordinate a change package across teams.", searchTerms: ["change", "coordinator", "continuity", "change package"] })]);
    script.rank = rankByName({ "CONTINUITY Change Coordinator": 0.9, "Bot Matchmaker": 0.2 });
    const m = (await plan("Coordinate a change across my teams")).json.mission as Mission;
    const sel = m.tasks[0].selected!;
    expect(sel).toMatchObject({ agentName: "CONTINUITY Change Coordinator", protocol: "open-agentic-web", capabilityId: "oaw.continuity-coordinator.network" });
    expect(sel.badges).toContain("open-agentic-web");
    expect(sel.agentPass.decision).toBe("approval_required");
    // Provider-page site actions are not executable, so they are never offered as capabilities.
    const prompt = rankInput(calls.find((c) => c.schemaName === "agent_ranking")!.prompt);
    expect(prompt.candidates.find((c) => c.name === "CONTINUITY Change Coordinator")!.capabilities.map((c) => c.capabilityId)).toEqual(["oaw.continuity-coordinator.network"]);
  });

  it("I+J: one mission can mix A2A and OAW agents", async () => {
    script.decompose = () => decomposition([task(), task({ intent: "Coordinate a change", searchTerms: ["change", "coordinator"] })]);
    script.rank = (input) => {
      const scores: Record<string, number>[] = [{ "Bot Matchmaker": 0.9 }, { "CONTINUITY Change Coordinator": 0.88 }];
      return JSON.stringify({ rankings: input.tasks.map((t, i) => JSON.parse(rankByName(scores[i])({ ...input, tasks: [t] })).rankings[0]) });
    };
    const m = (await plan("Discover research agents and coordinate a change")).json.mission as Mission;
    expect(m.tasks.map((t) => t.selected?.protocol)).toEqual(["a2a", "open-agentic-web"]);
    expect(m.selectedAgents).toHaveLength(2);
  });
});

describe("K/L/M. persistence, activity and no execution", () => {
  it("K: the mission and plan are persisted and owner-only", async () => {
    const m = (await plan("Find agents that can help me discover useful AI agents for researching the web.")).json.mission as Mission;
    const saved = (await store.missions.get(m.id))!;
    expect(saved).toMatchObject({ ownerUid: "alice", status: "AWAITING_APPROVAL", originalRequest: "Find agents that can help me discover useful AI agents for researching the web.", goal: m.goal, executionStarted: false });
    expect(saved.tasks[0].selected?.agentName).toBe("Bot Matchmaker");
    expect((await call(`/api/missions/${m.id}`)).json.mission.id).toBe(m.id);
    expect((await call("/api/missions")).json.missions.map((x: Mission) => x.id)).toContain(m.id);
    expect((await call(`/api/missions/${m.id}`, { token: "token-bob" })).status).toBe(404);
  });

  it("L: activity events are written in order, without prompts or mission text", async () => {
    const m = (await plan("Find agents that can help me discover useful AI agents for researching the web.")).json.mission as Mission;
    const events = (await call(`/api/missions/${m.id}/activity`)).json.events as { eventType: string; summary: string; missionId: string; taskId?: string; score?: number }[];
    expect(events.map((e) => e.eventType)).toEqual([
      "mission.created",
      "mission.planning.started",
      "mission.planning.completed",
      "agentmarket.discovery.started",
      "agentmarket.discovery.completed",
      "agent.ranked",
      "agent.selected",
      "agentpass.evaluated",
      "mission.plan.ready",
    ]);
    expect(events.every((e) => e.missionId === m.id)).toBe(true);
    expect(events.find((e) => e.eventType === "agent.selected")).toMatchObject({ taskId: "task_1", score: 0.93, agentName: "Bot Matchmaker", protocol: "a2a" });
    expect(events.find((e) => e.eventType === "agentpass.evaluated")).toMatchObject({ authorizationDecision: "approval_required", summary: "Approval required" });
    const raw = JSON.stringify(await store.activity.listForExecution(`plan-${m.id}`));
    expect(raw).not.toMatch(/researching the web/); // mission text
    expect(raw).not.toMatch(/mission planner of LifeMission/); // prompts
  });

  it("M: creating a plan never invokes a remote agent", async () => {
    script.decompose = () => decomposition([task(), task({ intent: "Coordinate a change", searchTerms: ["change", "coordinator"] })]);
    script.rank = rankByName({ "Bot Matchmaker": 0.9, "CONTINUITY Change Coordinator": 0.9, "Fodda Research Agent": 0.8, "Weather Now": 0.6 });
    const m = (await plan("Discover research agents and coordinate a change")).json.mission as Mission;
    expect(m.selectedAgents.length).toBeGreaterThan(0);
    expect(posts).toEqual({}); // no A2A POST to any agent endpoint
    const all = await store.activity.listForUser("alice", 500);
    expect(all.some((e) => /^a2a\.|^oaw\.|^result\./.test(e.eventType))).toBe(false);
    expect(store.auditLog.some((e) => e.type === "agent.execution")).toBe(false);
    expect(m.executionStarted).toBe(false);
  });

  it("existing execution keeps working after planning (same router, AgentPass approval still required)", async () => {
    const m = (await plan("Find agents for web research")).json.mission as Mission;
    const sel = m.tasks[0].selected!;
    const blocked = (await call(`/api/agents/${sel.agentId}/execute`, { body: { capabilityId: sel.capabilityId, message: "hi", missionId: m.id } })).json.result;
    expect(blocked.status).toBe("approval_required");
    expect(posts).toEqual({});
  });
});

// ---------- End-to-end mission: planning stages, browser OAW results, receipt, economics ----------
import { computeMissionStatus, missionEconomics, type MissionPeerHop } from "../../shared/missions";

describe("End-to-end mission (server side): stages, results, receipt, truthful economics", () => {
  const RELOCATION = "Move me from Louisville to Austin next month within a $3,000 setup budget";
  const relocationPlan = () =>
    JSON.stringify({
      goal: "Relocate to Austin",
      summary: "Coordinate the move and set up the new home.",
      tasks: [
        task({ intent: "Coordinate relocation services", description: "Coordinate moving, curbside permit, fiber and electricity schedules for the move.", searchTerms: ["change coordination", "relocation", "schedule changes", "moving", "multi-provider"], effect: "action" }),
        task({ intent: "Find an apartment in Austin", description: "Find rental apartments in Austin.", searchTerms: ["apartment", "rental", "housing"], effect: "read" }),
      ],
      constraints: { location: "Austin", deadline: "next month" },
      budget: { amount: 3000, currency: "USD" },
    });
  beforeEach(() => {
    // Task 1 fits CONTINUITY; nothing in the registry fits the apartment search (task 2).
    script = {
      decompose: () => relocationPlan(),
      rank: (input) => {
        const r = JSON.parse(rankByName({ "CONTINUITY Change Coordinator": 0.9, "Bot Matchmaker": 0.1 })(input));
        for (const t of r.rankings) if (t.taskId === "task_2") (t.candidates = t.candidates.map((c: { score: number }) => ({ ...c, score: 0.1 }))), (t.selectedAgentId = null);
        return JSON.stringify(r);
      },
    };
  });

  const hop = (peer: string, url: string, status: MissionPeerHop["status"], caller = "CONTINUITY Change Coordinator", detail: string | null = null): MissionPeerHop => ({ caller, peer, url, host: new URL(url).host, depth: caller === "LifeMission" ? 1 : 2, status, detail, answerExcerpt: status === "ran" ? `${peer} offers services.` : null });
  const G = "https://gpaschercher-sudo.github.io";
  const resultFor = (m: Mission, over: Record<string, unknown> = {}) => {
    const sel = m.tasks[0].selected!;
    return {
      taskId: "task_1",
      agentId: sel.agentId,
      executionId: "oaw-0b9c1d2e-aaaa-bbbb-cccc-1234567890ab",
      ok: true,
      approvedByUser: true,
      consent: { allowed: 8, declined: 0 },
      modelMode: "byok",
      modelCalls: 10,
      hops: [
        hop("CONTINUITY Change Coordinator", sel.networkUrl!, "ran", "LifeMission"),
        hop("MoveCo Express Assistant", `${G}/moveco-agentic-peer/moveco_dispatch`, "ran"),
        hop("CONTINUITY Change Coordinator", sel.networkUrl!, "skipped", "MoveCo Express Assistant", "that network was already consulted for this query"),
        hop("PermitFlow Civic Prep Assistant", `${G}/permitflow-agentic-peer/permitflow_advisor`, "ran"),
        hop("HomeConnect Fiber Assistant", `${G}/homeconnect-agentic-peer/homeconnect_scheduler`, "ran"),
        hop("PowerFlow Energy", `${G}/powerflow-agentic-peer/powerflow_grid`, "skipped", "CONTINUITY Change Coordinator", "the per-query limit of 4 third-party calls was reached"),
      ],
      resultText: "MoveCo Express: residential moves. Token sk-live-ABCDEFGHIJKLMNOP should never be stored.",
      error: null,
      startedAt: "2026-11-29T12:00:00.000Z",
      completedAt: "2026-11-29T12:00:14.500Z",
      latencyMs: 14500,
      ...over,
    };
  };

  it("streams the planner's real stages in order, then the mission (budget preserved from the user's text)", async () => {
    const r = await fetch(`${base}/api/missions`, { method: "POST", headers: { Authorization: "Bearer token-alice", "Content-Type": "application/json", Accept: "application/x-ndjson" }, body: JSON.stringify({ request: RELOCATION }) });
    expect(r.headers.get("content-type")).toContain("application/x-ndjson");
    const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
    const stages = lines.filter((l) => l.type === "stage").map((l) => `${l.stage}:${l.state}`);
    expect(stages).toEqual(["interpret:started", "interpret:completed", "discover:started", "discover:completed", "readiness:started", "readiness:completed", "match:started", "match:completed", "authorize:started", "authorize:completed", "team:started", "team:completed"]);
    const m = lines.at(-1).mission as Mission;
    expect(lines.at(-1).type).toBe("result");
    expect(m.budget).toEqual({ amount: 3000, currency: "USD" });
    expect(m.ownerUid).toBeUndefined();
  });

  it("streams a structured error (no fake stages after the failure)", async () => {
    script.decompose = () => "not json";
    const r = await fetch(`${base}/api/missions`, { method: "POST", headers: { Authorization: "Bearer token-alice", "Content-Type": "application/json", Accept: "application/x-ndjson" }, body: JSON.stringify({ request: RELOCATION }) });
    const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.type === "stage" ? `${l.stage}:${l.state}` : l.type)).toEqual(["interpret:started", "error"]);
    expect(lines[1]).toMatchObject({ status: 422, code: "PLANNER_INVALID_OUTPUT" });
  });

  it("selects the OAW agent through ranking and carries its registry network URL and published (unknown) pricing", async () => {
    const m = (await plan(RELOCATION)).json.mission as Mission;
    const sel = m.tasks[0].selected!;
    const cont = await byName("CONTINUITY Change Coordinator");
    expect(sel).toMatchObject({ agentName: "CONTINUITY Change Coordinator", protocol: "open-agentic-web", networkUrl: cont.oaw!.networkUrl, pricingInfo: { type: "unspecified", source: "external" }, pricing: "Pricing not published by provider" });
    expect(sel.agentPass.decision).toBe("approval_required");
    expect(m.tasks[1]).toMatchObject({ status: "unassigned", selected: null });
    expect(m.status).toBe("AWAITING_APPROVAL");
    const econ = missionEconomics(m);
    expect(econ).toMatchObject({ budget: { amount: 3000, currency: "USD" }, authorized: 0, knownCommittedCost: 0, remainingAuthority: null, budgetStatus: "cannot_evaluate" });
  });

  it("records a browser OAW result: status, receipt and activity derived from the reported trace, never the answer", async () => {
    const m = (await plan(RELOCATION)).json.mission as Mission;
    const r = await call(`/api/missions/${m.id}/results`, { body: resultFor(m) });
    expect(r.status).toBe(200);
    const saved = r.json.mission as Mission;
    expect(saved.status).toBe("COMPLETED_WITH_LIMITATIONS");
    expect(saved.executionStarted).toBe(true);
    expect(saved.results![0]).toMatchObject({ status: "completed_with_limitations", protocol: "open-agentic-web", durationMs: 14500, executionEvidence: { kind: "oaw", runtime: "official-oaw-browser-runtime", modelCalls: 10 } });
    expect(saved.results![0].result).not.toContain("sk-live-ABCDEFGHIJKLMNOP");
    const rc = saved.receipt!;
    expect(rc).toMatchObject({
      status: "COMPLETED_WITH_LIMITATIONS",
      agentsSelected: ["CONTINUITY Change Coordinator"],
      agentsContacted: ["CONTINUITY Change Coordinator"],
      peersCompleted: ["MoveCo Express Assistant", "PermitFlow Civic Prep Assistant", "HomeConnect Fiber Assistant"],
      peersSkipped: [{ name: "PowerFlow Energy", reason: "runtime interaction limit" }],
      protocolsUsed: ["Open Agentic Web"],
      approvalsGranted: ["CONTINUITY Change Coordinator"],
      modelCalls: 10,
      durationMs: 14500,
      budget: { amount: 3000, currency: "USD" },
      knownCommittedCost: 0,
    });
    expect(rc.tasksNotExecuted).toEqual([{ taskId: "task_2", intent: "Find an apartment in Austin", reason: "no executable agent found" }]);
    expect(rc.pricing.every((p) => !p.known && p.label === "Pricing not published by provider")).toBe(true);
    expect(rc.pricing.map((p) => p.agentName)).toEqual(expect.arrayContaining(["CONTINUITY Change Coordinator", "MoveCo Express Assistant"]));
    expect(JSON.stringify(rc)).not.toMatch(/\$487|8\.40|2,991/);

    const act = (await call(`/api/missions/${m.id}/activity`)).json.events as { eventType: string; summary: string }[];
    const types = act.map((e) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(["mission.created", "agent.selected", "mission.result.received", "mission.receipt.created"]));
    expect(JSON.stringify(act)).not.toContain("residential moves");
    expect((await store.missions.get(m.id))!.receipt).toBeTruthy();
    expect(Object.values(posts).reduce((a, b) => a + b, 0)).toBe(0); // the server contacted no agent
  });

  it("refuses results that do not belong to an approved OAW task", async () => {
    const m = (await plan(RELOCATION)).json.mission as Mission;
    const bad = async (over: Record<string, unknown>) => (await call(`/api/missions/${m.id}/results`, { body: resultFor(m, over) })).json.code;
    expect(await bad({ taskId: "task_2" })).toBe("INVALID_RESULT");
    expect(await bad({ agentId: "someone-else" })).toBe("INVALID_RESULT");
    expect(await bad({ approvedByUser: false })).toBe("INVALID_RESULT");
    expect(await bad({ executionId: "plan-123" })).toBe("INVALID_RESULT");
    expect((await call(`/api/missions/${m.id}/results`, { body: resultFor(m), token: "token-bob" })).status).toBe(404);
  });

  it("a failed run (e.g. consent declined) leaves the mission FAILED but retryable; a later success replaces it", async () => {
    const m = (await plan(RELOCATION)).json.mission as Mission;
    const failed = (await call(`/api/missions/${m.id}/results`, { body: resultFor(m, { ok: false, hops: [], resultText: null, error: { category: "consent_declined", message: "The user declined." } }) })).json.mission as Mission;
    expect(failed.status).toBe("FAILED");
    expect(failed.results![0].result).toBeNull();
    const ok = (await call(`/api/missions/${m.id}/results`, { body: resultFor(m) })).json.mission as Mission;
    expect(ok.results).toHaveLength(1);
    expect(ok.status).toBe("COMPLETED_WITH_LIMITATIONS");
  });

  it("mission status: COMPLETED only when every task ran fully; known prices allow a remaining-authority figure", async () => {
    const m = (await plan(RELOCATION)).json.mission as Mission;
    const only = { ...m, tasks: [m.tasks[0]] };
    const sel = m.tasks[0].selected!;
    const saved = (await call(`/api/missions/${m.id}/results`, { body: resultFor(m) })).json.mission as Mission;
    const full = { ...only, results: [{ ...saved.results![0], status: "completed" as const, hops: [] }] };
    expect(computeMissionStatus(full)).toBe("COMPLETED");
    const priced = { ...only, tasks: [{ ...m.tasks[0], selected: { ...sel, pricingInfo: { type: "free" as const, source: "publisher" as const } } }] };
    expect(missionEconomics(priced)).toMatchObject({ remainingAuthority: 3000, budgetStatus: "within_known_costs" });
  });
});


// ---------- Protocol-neutral mission execution: A2A (server adapter) + OAW (browser) in one mission ----------
import { buildInvocationRequest, normalizeTaskResult } from "../../shared/missions";

describe("Mission execution router: A2A and OAW tasks in one mission", () => {
  const MIXED = "Find research agents and coordinate my relocation schedule";
  beforeEach(() => {
    script = {
      decompose: () =>
        JSON.stringify({
          goal: "Research helpers and a coordinated move",
          summary: "",
          tasks: [
            task({ intent: "Discover AI agents", description: "Find AI agents and bots that can research the web.", effect: "read" }),
            task({ intent: "Coordinate relocation services", description: "Coordinate moving and utility schedules for the move.", searchTerms: ["change coordination", "relocation", "schedule changes", "moving"], effect: "action" }),
          ],
          constraints: { location: "Austin", deadline: "next month" },
          budget: { amount: 3000, currency: "USD" },
        }),
      rank: (input) => {
        const r = JSON.parse(rankByName({ "Bot Matchmaker": 0.93, "CONTINUITY Change Coordinator": 0.9 })(input));
        // task_1 → Bot Matchmaker (A2A), task_2 → CONTINUITY (OAW): drop the other from each task.
        for (const t of r.rankings) {
          const keep = t.taskId === "task_1" ? "Bot Matchmaker" : "CONTINUITY Change Coordinator";
          const id = input.candidates.find((c) => c.name === keep)!.agentId;
          t.candidates = t.candidates.filter((c: { agentId: string }) => c.agentId === id);
          t.selectedAgentId = id;
        }
        return JSON.stringify(r);
      },
    };
    for (const k of Object.keys(sentText)) delete sentText[k];
  });
  const planMixed = async () => (await plan(MIXED)).json.mission as Mission;
  const exec = (m: Mission, taskId: string, approve: boolean, token?: string) => call(`/api/missions/${m.id}/tasks/${taskId}/execute`, { body: { approve }, token });

  it("1/2/4/5: an executable A2A task runs through the EXISTING A2A adapter after approval and becomes a mission result", async () => {
    const m = await planMixed();
    expect(m.tasks[0].selected).toMatchObject({ agentName: "Bot Matchmaker", protocol: "a2a", executionState: "EXECUTABLE_NOW" });
    expect(m.tasks[1].selected).toMatchObject({ agentName: "CONTINUITY Change Coordinator", protocol: "open-agentic-web" });
    const r = await exec(m, "task_1", true);
    expect(r.status).toBe(200);
    expect(posts.botmatch).toBe(1);
    const saved = r.json.mission as Mission;
    expect(saved.status).toBe("AWAITING_APPROVAL"); // the OAW task has not run yet
    expect(saved.results![0]).toMatchObject({
      missionId: m.id, taskId: "task_1", agentName: "Bot Matchmaker", protocol: "a2a", status: "completed", result: "ok", approvedByUser: true, pricing: "Pricing not published by provider",
      executionEvidence: { kind: "a2a", adapter: "server-a2a-adapter", method: "SendMessage", version: "1.0", endpointDomain: `pub.test:${site.port}`, httpStatus: 200 },
    });
    // The invocation states goal, task, constraints and prepare-only; it names no other agent.
    expect(sentText.botmatch).toContain("Goal: Research helpers and a coordinated move.");
    expect(sentText.botmatch).toContain("overall budget: $3,000");
    expect(sentText.botmatch).toContain("Do not book, hold, purchase, submit or commit anything");
    expect(sentText.botmatch).not.toMatch(/CONTINUITY|MoveCo/);

    const act = (await call(`/api/missions/${m.id}/activity`)).json.events as { eventType: string; summary: string; taskId?: string }[];
    const order = ["mission.task.execution.requested", "agentpass.decision", "agentpass.approval.granted", "a2a.execution.started", "a2a.request.sent", "a2a.response.received", "mission.result.received"];
    const types = act.map((e) => e.eventType);
    let last = -1;
    for (const t of order) {
      const i = types.indexOf(t, last + 1);
      expect(i, t).toBeGreaterThan(last);
      last = i;
    }
    expect(JSON.stringify(act)).not.toContain("Prepare options and a plan only"); // no payloads in activity
  });

  it("3: without approval, or when AgentPass denies, NO remote A2A request is made and no result is stored", async () => {
    const m = await planMixed();
    const noApproval = await exec(m, "task_1", false);
    expect(noApproval).toMatchObject({ status: 403, json: { code: "APPROVAL_REQUIRED" } });
    // AgentPass now denies the task's capability (no longer executable on the record), while the agent itself
    // stays executable through another capability: readiness passes, AgentPass refuses, approval cannot override it.
    const bot = await byName("Bot Matchmaker");
    const capId = m.tasks[0].selected!.capabilityId;
    const cap = bot.capabilities.find((c) => c.id === capId)!;
    await store.agents.put({ ...bot, capabilities: [{ ...cap, executable: false }, { ...cap, id: `${capId}-other` }] });
    const denied = await exec(m, "task_1", true);
    expect(denied).toMatchObject({ status: 403, json: { code: "AGENTPASS_DENIED" } });
    expect(posts.botmatch ?? 0).toBe(0);
    expect((await store.missions.get(m.id))!.results ?? []).toEqual([]);
    expect((await exec(m, "task_1", true, "token-bob")).status).toBe(404);
  });

  it("Part 5: a 'completed' A2A answer that only asks for credentials is recorded as action_required, not success", async () => {
    const m = await planMixed();
    // Same endpoint, but answering like a credential-gated agent (observed live from a real A2A agent).
    const gate = "Endpoint is operational. Provide an API key via Authorization header for full access.";
    const prev = routesOverride;
    routesOverride = gate;
    const r = (await exec(m, "task_1", true)).json.mission as Mission;
    routesOverride = prev;
    expect(r.results![0]).toMatchObject({ status: "action_required", protocol: "a2a" });
    expect(r.results![0].limitations[0]).toMatch(/asked for credentials/);
  });

  it("OAW tasks are never executed by the server (browser channel only)", async () => {
    const m = await planMixed();
    expect(await exec(m, "task_2", true)).toMatchObject({ status: 409, json: { code: "BROWSER_CHANNEL" } });
  });

  it("6/7/8/12: A2A + OAW through one mission abstraction; receipt lists both protocols; no peers claimed without trace; pricing stays unknown", async () => {
    const m = await planMixed();
    await exec(m, "task_1", true);
    const sel = m.tasks[1].selected!;
    const oaw = {
      taskId: "task_2", agentId: sel.agentId, executionId: "oaw-11111111-2222-3333-4444-555555555555", ok: true, approvedByUser: true, consent: { allowed: 1, declined: 0 }, modelMode: "byok", modelCalls: 2,
      hops: [{ caller: "LifeMission", peer: "CONTINUITY Change Coordinator", url: sel.networkUrl, host: "x", depth: 1, status: "ran", detail: null, answerExcerpt: null }],
      resultText: "Here is a coordination plan.", error: null, startedAt: "2026-11-29T12:00:00Z", completedAt: "2026-11-29T12:00:30Z", latencyMs: 30000,
    };
    const done = (await call(`/api/missions/${m.id}/results`, { body: oaw })).json.mission as Mission;
    expect(done.status).toBe("COMPLETED");
    const rc = done.receipt!;
    expect(rc.protocolsUsed).toEqual(["A2A", "Open Agentic Web"]);
    expect(rc.agentsContacted).toEqual(["Bot Matchmaker", "CONTINUITY Change Coordinator"]);
    expect(rc.tasks.map((t) => [t.intent, t.agentName, t.protocol, t.status])).toEqual([
      ["Discover AI agents", "Bot Matchmaker", "A2A", "completed"],
      ["Coordinate relocation services", "CONTINUITY Change Coordinator", "Open Agentic Web", "completed"],
    ]);
    expect(rc.peersCompleted).toEqual([]); // the trace shows no nested hop, so none is claimed
    expect(rc.modelCalls).toBe(2); // OAW model calls only
    expect(rc.pricing.every((p) => !p.known)).toBe(true);
    expect(JSON.stringify(rc)).not.toMatch(/\$\d+\.\d{2}/);
  });

  it("Part 5: an OAW agent that answers with a form asking for input is recorded as action_required (fail closed)", async () => {
    const m = await planMixed();
    const sel = m.tasks[1].selected!;
    const body = { taskId: "task_2", agentId: sel.agentId, executionId: "oaw-11111111-2222-3333-4444-555555555556", ok: true, requestedInput: true, approvedByUser: true, consent: { allowed: 1, declined: 0 }, modelMode: "byok", modelCalls: 2, hops: [], resultText: "Please use the form above.", error: null, startedAt: "", completedAt: "", latencyMs: 1 };
    const r = (await call(`/api/missions/${m.id}/results`, { body })).json.mission as Mission;
    expect(r.results![0]).toMatchObject({ status: "action_required" });
    expect(r.results![0].limitations[0]).toMatch(/did not continue and nothing was booked or paid/);
  });

  it("the invocation request is generic: goal, task, user constraints, prepare-only; no agent or peer names", () => {
    const t = { id: "task_1", intent: "Arrange the move", description: "Book or schedule the moving service for next month.", searchTerms: [], effect: "action", requiredCapabilities: [], optionalCapabilities: [], status: "approval_required", selected: null, alternatives: [], discovery: { matched: 0, candidatePool: 0, excluded: [] }, note: null } as Mission["tasks"][number];
    const text = buildInvocationRequest({ goal: "Move from Louisville to Austin next month within a $3,000 setup budget", constraints: { location: "Louisville to Austin", deadline: "next month" }, budget: { amount: 3000, currency: "USD" } }, t);
    expect(text).toBe(
      "Goal: Move from Louisville to Austin next month within a $3,000 setup budget.\nTask: Arrange the move. Book or schedule the moving service for next month.\nConstraints: location: Louisville to Austin; timing: next month; overall budget: $3,000.\nPrepare options and a plan only. Do not book, hold, purchase, submit or commit anything; the user approves any such step separately.\nIf you work with partner providers or specialist tools, ask the relevant ones what they offer for this task and summarize their answers.",
    );
  });

  it("results stored before this change (OAW-only shape) are still read", () => {
    const legacy = { taskId: "task_3", agentId: "oaw-x", agentName: "CONTINUITY Change Coordinator", status: "completed", modelMode: "byok", modelCalls: 2, hops: [], networkUrl: "https://x/y", resultText: "hi", latencyMs: 33718, approvedByUser: true, consent: { allowed: 1, declined: 0 } };
    expect(normalizeTaskResult(legacy, "m")).toMatchObject({ protocol: "open-agentic-web", result: "hi", durationMs: 33718, executionEvidence: { kind: "oaw", modelCalls: 2 } });
  });
});


// ---------- Ranking robustness (per-task candidate sets) and "Try another agent" ----------
import { createMissionPlanner } from "./planner";
import { filterRanking } from "./schema";

describe("Ranking robustness: every agent id must come from THAT task's AgentMarket candidates", () => {
  type Diag = Parameters<NonNullable<Parameters<typeof createMissionPlanner>[0]["onDiagnostics"]>>[0];
  let diags: Diag[];
  const twoTasks = () =>
    JSON.stringify({
      goal: "Bots and weather",
      summary: "",
      tasks: [
        task({ intent: "Discover AI agents", description: "Find AI agents and bots for a job.", searchTerms: ["discover", "bots", "agent matching"] }),
        task({ intent: "Get the forecast", description: "Weather forecast for a city.", searchTerms: ["weather", "forecast", "city"] }),
      ],
      constraints: { location: null, deadline: null },
      budget: { amount: null, currency: null },
    });
  /** A planner over the same seeded registry, with 2 candidates per task so the pools differ. */
  const small = () => createMissionPlanner({ store, llm: fakeLlm, disabledSources: async () => new Set(), requireHttps: false, poolSize: 2, debug: false, onDiagnostics: (d) => diags.push(d) });
  const ids = async () => Object.fromEntries((await store.agents.listAll(200)).map((a) => [a.name, a.id]));
  const cand = (agentId: string, score: number) => ({ agentId, capabilityId: "", score, reason: "fits", matchedSkills: [] });
  beforeEach(() => {
    diags = [];
    script.decompose = () => twoTasks();
  });
  const pools = () => Object.fromEntries(diags[0].tasks.map((t) => [t.taskId, t.sent]));

  it("1/11: an id from ANOTHER task's pool is rejected for this task, recorded, and never reaches the mission", async () => {
    const id = await ids();
    script.rank = (input) =>
      JSON.stringify({
        rankings: input.tasks.map((t) =>
          t.taskId === "task_2"
            ? { taskId: t.taskId, candidates: [cand(id["Bot Matchmaker"], 0.95), cand(id["Weather Now"], 0.9)], selectedAgentId: id["Bot Matchmaker"] }
            : { taskId: t.taskId, candidates: [cand(id["Bot Matchmaker"], 0.9)], selectedAgentId: id["Bot Matchmaker"] },
        ),
      });
    const m = await small().planMission("alice", "Find bots and get the weather");
    const p = pools();
    expect(p.task_1).toContain(id["Bot Matchmaker"]);
    expect(p.task_2).not.toContain(id["Bot Matchmaker"]); // the two pools really differ
    expect(diags[0].tasks.find((t) => t.taskId === "task_2")!.rejected).toEqual([id["Bot Matchmaker"]]);
    const t2 = m.tasks[1];
    expect(t2.selected?.agentName).toBe("Weather Now");
    expect([t2.selected, ...t2.alternatives].map((c) => c!.agentId)).not.toContain(id["Bot Matchmaker"]);
    expect(m.planner!.warnings!.some((w) => w.startsWith("task_2: discarded 1 agent id"))).toBe(true);
    expect(calls.filter((c) => c.schemaName === "agent_ranking")).toHaveLength(1); // valid candidates remained: no retry
    // 11. The rejected id cannot be selected or executed for task_2.
    expect((await call(`/api/missions/${m.id}/tasks/task_2/select`, { body: { agentId: id["Bot Matchmaker"] } })).json.code).toBe("NOT_A_CANDIDATE");
    // Each task's prompt held ONLY its own candidates.
    const prompt = JSON.parse(calls.find((c) => c.schemaName === "agent_ranking")!.prompt);
    expect(prompt.candidates).toBeUndefined();
    expect(prompt.tasks[1].candidates.map((c: { agentId: string }) => c.agentId)).toEqual(p.task_2);
  });

  it("2: [valid, invalid, valid] → the invalid id is discarded and the valid ranking continues", () => {
    const f = filterRanking({ rankings: [{ taskId: "task_2", candidates: [cand("B", 0.9), cand("X", 0.8), cand("A", 0.7)], selectedAgentId: "B" }] }, new Map([["task_2", new Set(["A", "B", "C"])]]));
    expect(f.rankings.get("task_2")!.candidates.map((c) => c.agentId)).toEqual(["B", "A"]);
    expect(f.rejected.get("task_2")).toEqual(["X"]);
    expect(f.missing).toEqual([]);
  });

  it("3/4: all-invalid → one stricter retry; still all-invalid → deterministic ranking of the ORIGINAL candidates only", async () => {
    script.rank = (input) => JSON.stringify({ rankings: input.tasks.map((t) => ({ taskId: t.taskId, candidates: [cand("a2a-ffffffffffffffff", 0.99)], selectedAgentId: "a2a-ffffffffffffffff" })) });
    const m = await small().planMission("alice", "Find bots and get the weather");
    const rankCalls = calls.filter((c) => c.schemaName === "agent_ranking");
    expect(rankCalls).toHaveLength(2);
    expect(rankCalls[1].prompt).toMatch(/ids not in its candidates: a2a-ffffffffffffffff/);
    expect(rankCalls[1].prompt).toMatch(/use ONLY an agentId copied exactly from that task's own "candidates" array/);
    const p = pools();
    for (const t of m.tasks) {
      for (const c of [t.selected, ...t.alternatives].filter(Boolean)) {
        expect(p[t.id]).toContain(c!.agentId);
        expect(c!.rankingSource).toBe("deterministic-fallback");
      }
      expect(t.note).toMatch(/Ranked from AgentMarket evidence/);
    }
    expect(m.tasks[1].selected?.agentName).toBe("Weather Now"); // best search match in its own pool
    expect(m.status).not.toBe("FAILED");
  });

  it("4b: a malformed response twice also falls back instead of failing the mission", async () => {
    script.rank = () => "not json at all";
    const m = await small().planMission("alice", "Find bots and get the weather");
    expect(m.tasks.every((t) => t.selected?.rankingSource === "deterministic-fallback")).toBe(true);
    expect(m.planner!.warnings!.filter((w) => /not valid JSON/.test(w))).toHaveLength(2);
  });

  it("5: no candidate at all → the task has no suitable agent and the mission still plans", async () => {
    const none = createMissionPlanner({ store, llm: fakeLlm, disabledSources: async () => new Set(), requireHttps: false, poolSize: 0, debug: false });
    const m = await none.planMission("alice", "Find bots and get the weather");
    expect(m.tasks.map((t) => [t.status, t.selected])).toEqual([["unassigned", null], ["unassigned", null]]);
    expect(m.status).toBe("PLAN_READY");
    expect(calls.filter((c) => c.schemaName === "agent_ranking")).toHaveLength(0);
  });
});

describe("Credential gate, mission usability and 'Try another agent'", () => {
  const research = () =>
    JSON.stringify({
      goal: "Research AI agents",
      summary: "",
      tasks: [task({ intent: "Research agents", description: "Find AI agents and bots that can research the web.", effect: "read" })],
      constraints: { location: null, deadline: null },
      budget: { amount: null, currency: null },
    });
  beforeEach(() => {
    script = { decompose: () => research(), rank: rankByName({ "Fodda Research Agent": 0.9, "Bot Matchmaker": 0.82, "CONTINUITY Change Coordinator": 0.6, "Weather Now": 0.05 }) };
  });
  const exec = (m: Mission, approve = true) => call(`/api/missions/${m.id}/tasks/task_1/execute`, { body: { approve } });
  const select = (m: Mission, agentId: string) => call(`/api/missions/${m.id}/tasks/task_1/select`, { body: { agentId } });

  it("6: a credential-gated answer → NEEDS MORE INFORMATION, observed as REQUIRES_CREDENTIAL; the next plan prefers an equally capable READY agent", async () => {
    const m = (await plan("Research AI agents")).json.mission as Mission;
    expect(m.tasks[0].selected).toMatchObject({ agentName: "Fodda Research Agent", credentialRequirement: "UNKNOWN", missionUsability: "READY" });
    routesOverride = "Endpoint is operational. Provide an API key via Authorization header for full access.";
    const r = (await exec(m)).json.mission as Mission;
    routesOverride = null;
    expect(r.results![0]).toMatchObject({ status: "action_required", executionEvidence: { kind: "a2a", credentialGate: true } });
    expect((await store.observations.listAll()).map((o) => o.agentId)).toEqual([m.tasks[0].selected!.agentId]);
    const again = (await plan("Research AI agents")).json.mission as Mission;
    expect(again.tasks[0].selected?.agentName).toBe("Bot Matchmaker"); // 0.82 READY beats 0.90 that needs a credential
    const fodda = again.tasks[0].alternatives.find((a) => a.agentName === "Fodda Research Agent")!;
    expect(fodda).toMatchObject({ credentialRequirement: "REQUIRED", missionUsability: "REQUIRES_CREDENTIAL", credentialEvidence: expect.stringMatching(/Asked for its own API credential/) });
    // Still selectable when it is clearly the best fit.
    script.rank = rankByName({ "Fodda Research Agent": 0.95, "Bot Matchmaker": 0.6 });
    expect(((await plan("Research AI agents")).json.mission as Mission).tasks[0].selected?.agentName).toBe("Fodda Research Agent");
  });

  it("7/8/9: Try another agent uses ONLY the task's own validated candidates, re-runs AgentPass, then the existing A2A adapter", async () => {
    const m = (await plan("Research AI agents")).json.mission as Mission;
    routesOverride = "Provide an API key for full access.";
    await exec(m);
    routesOverride = null;
    const alts = m.tasks[0].alternatives.map((a) => a.agentName);
    expect(alts).toEqual(expect.arrayContaining(["Bot Matchmaker"]));
    // 7. An agent outside the task's validated candidates is refused, even a real registry agent.
    const weather = await byName("Weather Now");
    expect(alts).not.toContain("Weather Now");
    expect((await select(m, weather.id)).json.code).toBe("NOT_A_CANDIDATE");
    expect((await select(m, "a2a-ffffffffffffffff")).json.code).toBe("NOT_A_CANDIDATE");
    // 8. AgentPass is re-evaluated on the CURRENT record: a now-blocked alternative cannot be switched to.
    const bot = await byName("Bot Matchmaker");
    await store.agents.patch(bot.id, { capabilities: bot.capabilities.map((c) => ({ ...c, mode: "transaction" as const })) });
    expect((await select(m, bot.id)).json.code).toBe("AGENTPASS_DENIED");
    await store.agents.patch(bot.id, { capabilities: bot.capabilities });
    const switched = (await select(m, bot.id)).json.mission as Mission;
    expect(switched.tasks[0].selected).toMatchObject({ agentName: "Bot Matchmaker", agentPass: { decision: "approval_required" } });
    expect(switched.tasks[0].alternatives[0].agentName).toBe("Fodda Research Agent"); // previous one kept as an alternative
    expect(switched.results).toEqual([]);
    expect(switched.supersededResults![0]).toMatchObject({ agentName: "Fodda Research Agent", status: "action_required" });
    expect(switched.status).toBe("AWAITING_APPROVAL");
    // 9. It runs through the SAME router + existing A2A adapter, after approval.
    const before = posts.botmatch ?? 0;
    expect((await exec(switched, false)).json.code).toBe("APPROVAL_REQUIRED");
    expect(posts.botmatch ?? 0).toBe(before);
    const ran = (await exec(switched)).json.mission as Mission;
    expect(posts.botmatch).toBe(before + 1);
    expect(ran.results![0]).toMatchObject({ agentName: "Bot Matchmaker", protocol: "a2a", status: "completed" });
    const act = (await call(`/api/missions/${m.id}/activity`)).json.events as { eventType: string }[];
    expect(act.map((e) => e.eventType)).toContain("mission.task.agent.changed");
  });

  it("10: switching to an OAW alternative routes the task to the browser runtime (never the server)", async () => {
    const m = (await plan("Research AI agents")).json.mission as Mission;
    const cont = m.tasks[0].alternatives.find((a) => a.agentName === "CONTINUITY Change Coordinator")!;
    const switched = (await select(m, cont.agentId)).json.mission as Mission;
    expect(switched.tasks[0].selected).toMatchObject({ protocol: "open-agentic-web", networkUrl: expect.stringContaining("/continuity-agentic-web/continuity_coordinator") });
    expect((await exec(switched)).json.code).toBe("BROWSER_CHANNEL");
  });
});
