import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { IncomingMessage, Server } from "node:http";
import { createApp } from "../app";
import { createMemoryStore } from "../store/memoryStore";
import { html, startServer, testFetchOptions, type Handler } from "../test/helpers";
import { buildRequest, parseResponse } from "./a2aAdapter";
import { classifyExecution } from "./readiness";
import type { AgentActivityEvent, NormalizedExecutionResult, RegistryAgent } from "../../shared/agentify";
import type { AgentSource } from "../../shared/sources";

/**
 * A2A execution through the production router: NANDA → AgentMarket → readiness → AgentPass → A2A adapter.
 * The fake A2A servers implement the JSON-RPC binding exactly as the A2A 1.0 / 0.3 specs describe and
 * REJECT anything else, so a passing test proves the request is standards-compatible.
 */
const FIX = fileURLToPath(new URL("../test/fixtures/continuity/", import.meta.url));
const read = (f: string) => readFileSync(FIX + f, "utf8");

let site: Awaited<ReturnType<typeof startServer>>;
const P = () => `http://pub.test:${site.port}`;
const N = () => `http://nanda.test:${site.port}`;
const A2A = "application/a2a-agent-card+json";

let echoMode: "task" | "message" | "version-error" | "http401" | "hang" | "input-required" | "failed" | "html" = "task";
const hits: Record<string, number> = {};
const seenHeaders: Record<string, string | string[] | undefined>[] = [];

const readBody = (req: IncomingMessage) => new Promise<string>((r) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => r(b));
});
const rpc = (res: import("node:http").ServerResponse, id: unknown, payload: Record<string, unknown>, status = 200) => {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ jsonrpc: "2.0", id, ...payload }));
};

/** A2A 1.0 JSON-RPC server (spec §9). */
const a2a10 = (name: string): Handler => async (req, res) => {
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.end("POST only");
  }
  hits[name] = (hits[name] ?? 0) + 1;
  seenHeaders.push(req.headers);
  const body = JSON.parse(await readBody(req));
  if (echoMode === "hang") return;
  if (echoMode === "http401") {
    res.statusCode = 401;
    return res.end("unauthorized");
  }
  if (echoMode === "html") {
    res.setHeader("content-type", "text/html");
    return res.end("<html>nope</html>");
  }
  if (echoMode === "version-error") return rpc(res, body.id, { error: { code: -32009, message: "Version not supported" } });
  if (req.headers["a2a-version"] !== "1.0") return rpc(res, body.id, { error: { code: -32009, message: "A2A-Version 1.0 required" } });
  if (body.method !== "SendMessage") return rpc(res, body.id, { error: { code: -32601, message: "Method not found" } });
  const m = body.params?.message;
  if (m?.role !== "ROLE_USER" || typeof m?.parts?.[0]?.text !== "string" || !m.messageId) return rpc(res, body.id, { error: { code: -32602, message: "Invalid params" } });
  const text = m.parts[0].text;
  if (echoMode === "message") return rpc(res, body.id, { result: { message: { messageId: "m2", role: "ROLE_AGENT", parts: [{ text: `echo: ${text}` }] } } });
  const state = echoMode === "input-required" ? "TASK_STATE_INPUT_REQUIRED" : echoMode === "failed" ? "TASK_STATE_FAILED" : "TASK_STATE_COMPLETED";
  return rpc(res, body.id, { result: { task: { id: "t1", contextId: "c1", status: { state }, artifacts: [{ artifactId: "a1", parts: [{ text: `echo: ${text}` }, { data: { length: text.length } }] }] } } });
};

/** A2A 0.3 JSON-RPC server (v0.3.0 spec). */
const a2a03: Handler = async (req, res) => {
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.end();
  }
  hits.legacy = (hits.legacy ?? 0) + 1;
  const body = JSON.parse(await readBody(req));
  if (body.method !== "message/send") return rpc(res, body.id, { error: { code: -32601, message: "Method not found" } });
  const m = body.params?.message;
  if (m?.role !== "user" || m?.parts?.[0]?.kind !== "text") return rpc(res, body.id, { error: { code: -32602, message: "Invalid params" } });
  rpc(res, body.id, { result: { kind: "task", id: "t03", contextId: "c03", status: { state: "completed" }, artifacts: [{ artifactId: "x", parts: [{ kind: "text", text: `legacy: ${m.parts[0].text}` }] }] } });
};

const card10 = (name: string, extra: Record<string, unknown> = {}) => JSON.stringify({
  name, description: `${name} agent`, version: "1.0.0", capabilities: { streaming: false }, defaultInputModes: ["text/plain"], defaultOutputModes: ["text/plain"],
  skills: [{ id: "echo", name: "Echo", description: "Echoes text" }],
  supportedInterfaces: [{ url: `${P()}/${name}/a2a`, protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
  ...extra,
});

const cards: Record<string, () => string> = {
  echo: () => card10("echo"),
  legacy: () => JSON.stringify({ name: "legacy", description: "0.3 agent", version: "1", protocolVersion: "0.3.0", preferredTransport: "JSONRPC", url: `${P()}/legacy/a2a`, defaultInputModes: ["text/plain"], skills: [{ id: "echo", name: "Echo" }] }),
  // Advertises 1.0 and 0.3; its 1.0 interface rejects the version → adapter falls back to 0.3.
  dual: () => card10("dualv1", { protocolVersion: "0.3.0", url: `${P()}/legacy/a2a`, preferredTransport: "JSONRPC", name: "dual" }),
  secured: () => card10("secured", { securitySchemes: { bearer: { type: "http", scheme: "bearer" } }, securityRequirements: [{ bearer: [] }] }),
  grpc: () => card10("grpc", { supportedInterfaces: [{ url: `${P()}/grpc`, protocolBinding: "GRPC", protocolVersion: "1.0" }] }),
  noversion: () => card10("noversion", { supportedInterfaces: [{ url: `${P()}/noversion/a2a`, protocolBinding: "JSONRPC" }] }),
  dead: () => card10("dead", { supportedInterfaces: [{ url: `http://dead.test:${site.port}/a2a`, protocolBinding: "JSONRPC", protocolVersion: "1.0" }] }),
};

const entry = (id: string, url: string) => ({ identifier: `urn:air:pub.test:agent:${id}`, displayName: id, type: A2A, url, tags: [], publisher: { identifier: "pub.test", displayName: "Pub", identityType: "dns" }, extensions: { "org.projectnanda": { status: "active", domainVerified: true } } });

beforeAll(async () => {
  const routes: Record<string, Handler> = {
    "/api/v1/index": (_q, r) => {
      const list = Object.keys(cards).map((k) => entry(k, `${P()}/cards/${k}.json`));
      r.setHeader("content-type", "application/json");
      r.setHeader("x-total-count", String(list.length));
      r.end(JSON.stringify(list));
    },
    "/echo/a2a": a2a10("echo"),
    "/dualv1/a2a": async (req, res) => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        return res.end();
      }
      hits.dualv1 = (hits.dualv1 ?? 0) + 1;
      rpc(res, JSON.parse(await readBody(req)).id, { error: { code: -32009, message: "Version not supported" } });
    },
    "/legacy/a2a": a2a03,
    "/secured/a2a": a2a10("secured"),
    "/noversion/a2a": a2a10("noversion"),
  };
  for (const k of Object.keys(cards)) routes[`/cards/${k}.json`] = (_q, r) => {
    r.setHeader("content-type", A2A);
    r.end(cards[k]());
  };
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
    a2aTimeoutMs: 600,
    ...over,
  });

beforeEach(async () => {
  echoMode = "task";
  for (const k of Object.keys(hits)) delete hits[k];
  seenHeaders.length = 0;
  if (api) await new Promise<void>((r) => api.close(() => r()));
  store = createMemoryStore();
  api = mkApp().listen(0);
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (path: string, opts: { method?: string; body?: unknown } = {}): Promise<{ status: number; json: any }> => {
  const r = await fetch(`${base}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { Authorization: "Bearer token-alice", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: r.status, json: await r.json() };
};
const importNanda = async () => (await call("/api/agent-sources", { body: { name: "NANDA", sourceUrl: N(), sourceType: "nanda-registry" } })).json as { source: AgentSource };
const byName = async (name: string) => (await store.agents.listAll(100)).find((a) => a.name === name)!;
const run = async (name: string, body: Record<string, unknown>) => (await call(`/api/agents/${(await byName(name)).id}/test-execution`, { body })).json.result as NormalizedExecutionResult;

describe("A2A request/response format (spec)", () => {
  it("builds 1.0 and 0.3 JSON-RPC requests exactly as specified", () => {
    expect(buildRequest("1.0", "hi", "1", "m").body).toEqual({ jsonrpc: "2.0", id: "1", method: "SendMessage", params: { message: { role: "ROLE_USER", parts: [{ text: "hi" }], messageId: "m" } } });
    expect(buildRequest("1.0", "hi", "1", "m").headers["A2A-Version"]).toBe("1.0");
    expect(buildRequest("0.3", "hi", "1", "m").body).toMatchObject({ method: "message/send", params: { message: { kind: "message", role: "user", parts: [{ kind: "text", text: "hi" }] } } });
  });

  it("parses tasks/messages from both versions and categorizes errors", () => {
    expect(parseResponse("1.0", 200, JSON.stringify({ jsonrpc: "2.0", id: 1, result: { task: { id: "t", status: { state: "TASK_STATE_COMPLETED" }, artifacts: [{ parts: [{ text: "ok" }] }] } } }), 5)).toMatchObject({ ok: true, remoteState: "completed", text: "ok" });
    expect(parseResponse("0.3", 200, JSON.stringify({ jsonrpc: "2.0", id: 1, result: { kind: "message", parts: [{ kind: "text", text: "hey" }] } }), 5)).toMatchObject({ ok: true, text: "hey" });
    expect(parseResponse("1.0", 200, JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32009, message: "v" } }), 5).error?.category).toBe("unsupported_version");
    expect(parseResponse("1.0", 401, "denied", 5).error?.category).toBe("authentication_required");
    expect(parseResponse("1.0", 502, "<html>", 5).error?.category).toBe("remote_error");
    expect(parseResponse("1.0", 200, "not json", 5).error?.category).toBe("protocol_error");
    expect(parseResponse("1.0", 200, JSON.stringify({ jsonrpc: "2.0", id: 1, result: { task: { status: { state: "TASK_STATE_WORKING" } } } }), 5)).toMatchObject({ ok: false, remoteState: "working" });
  });
});

describe("execution readiness", () => {
  it("classifies real cards: valid card alone is never enough", async () => {
    await importNanda();
    const r = (await call("/api/agents/execution-readiness")).json;
    const state = (n: string) => Object.entries(r.groups as Record<string, { name: string }[]>).find(([, v]) => v.some((a) => a.name === n))?.[0];
    expect(state("echo")).toBe("EXECUTABLE_NOW");
    expect(state("legacy")).toBe("EXECUTABLE_NOW");
    expect(state("dual")).toBe("EXECUTABLE_NOW");
    expect(state("secured")).toBe("ADAPTER_REQUIRED"); // authentication required
    expect(state("grpc")).toBe("ADAPTER_REQUIRED"); // unsupported binding
    expect(state("noversion")).toBe("ADAPTER_REQUIRED"); // undeclared version: never guessed
    expect(state("dead")).toBe("UNAVAILABLE"); // endpoint unreachable
    const reasons = (n: string) => Object.values(r.groups as Record<string, { name: string; reasons: string[] }[]>).flat().find((a) => a.name === n)!.reasons.join(" ");
    expect(reasons("secured")).toMatch(/Authentication required/);
    expect(reasons("grpc")).toMatch(/GRPC/);
    expect(reasons("noversion")).toMatch(/version/i);
    expect(reasons("dead")).toMatch(/unreachable/i);
    expect(r.counts).toMatchObject({ EXECUTABLE_NOW: 3, ADAPTER_REQUIRED: 3, UNAVAILABLE: 1 });
  });

  it("agentified companions are DISCOVERY_ONLY", () => {
    const companion = { status: "PUBLISHED", source: "lifemission", verificationStatus: "PARTIALLY_VERIFIED", capabilities: [] } as unknown as RegistryAgent;
    expect(classifyExecution(companion, new Set()).state).toBe("DISCOVERY_ONLY");
  });

  it("executable A2A agents become LifeMission discovery candidates; others do not", async () => {
    await importNanda();
    const echo = await byName("echo");
    const cap = echo.capabilities.find((c) => c.name === "Echo")!;
    const found = (await call(`/api/discovery?capability=${cap.id}`)).json.candidates;
    expect(found.map((c: { agent: { id: string } }) => c.agent.id)).toContain(echo.id);
    const secured = await byName("secured");
    expect((await call(`/api/discovery?capability=${secured.capabilities[0].id}`)).json.candidates.map((c: { agent: { id: string } }) => c.agent.id)).not.toContain(secured.id);
  });
});

describe("execution router (test-execution uses the production path)", () => {
  it("AgentPass requires explicit approval before any remote call", async () => {
    await importNanda();
    const r = await run("echo", { message: "hello" });
    expect(r).toMatchObject({ status: "approval_required", protocol: "a2a", agentPass: { decision: "approval_required" }, error: { category: "approval_required" } });
    expect(hits.echo ?? 0).toBe(0);
  });

  it("invokes an A2A 1.0 agent, normalizes the result and records activity (no payloads, no credentials)", async () => {
    await importNanda();
    const r = await run("echo", { message: "find bots for writing", approve: true });
    expect(r).toMatchObject({
      status: "succeeded",
      protocol: "a2a",
      protocolVersion: "1.0",
      binding: "JSONRPC",
      endpointDomain: `pub.test:${site.port}`,
      approvedByUser: true,
      httpStatus: 200,
      remoteState: "completed",
      taskId: "t1",
      text: "echo: find bots for writing",
      data: [{ length: 21 }],
      error: null,
    });
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    expect(hits.echo).toBe(1);
    expect(seenHeaders[0].authorization).toBeUndefined();
    expect(seenHeaders[0].cookie).toBeUndefined();
    const events = (await call(`/api/activity?executionId=${r.executionId}`)).json.events as AgentActivityEvent[];
    expect(events.map((e) => [e.actor, e.eventType])).toEqual([
      ["LifeMission", "capability.requested"],
      ["AgentMarket", "agent.selected"],
      ["AgentPass", "agentpass.decision"],
      ["User", "agentpass.approval.granted"],
      ["LifeMission", "a2a.execution.started"],
      ["echo", "a2a.request.sent"],
      ["echo", "a2a.response.received"],
      ["LifeMission", "result.accepted"],
    ]);
    expect(events[2]).toMatchObject({ summary: "A2A action authorized (approved by you)", authorizationDecision: "approval_required" });
    expect(events[6].latencyMs).toBe(r.latencyMs);
    for (const e of events) {
      expect(e).toMatchObject({ missionId: expect.stringMatching(/^test-/), agentId: r.agentId, agentName: "echo", protocol: "a2a", endpointDomain: `pub.test:${site.port}` });
      expect(JSON.stringify(e)).not.toContain("find bots for writing"); // no payloads
      expect(JSON.stringify(e)).not.toMatch(/Bearer|token-alice/);
    }
  });

  it("invokes an A2A 0.3 agent with the 0.3 format", async () => {
    await importNanda();
    const r = await run("legacy", { message: "hi", approve: true });
    expect(r).toMatchObject({ status: "succeeded", protocolVersion: "0.3", text: "legacy: hi", remoteState: "completed" });
  });

  it("falls back once to another advertised version when the remote rejects the version", async () => {
    await importNanda();
    const r = await run("dual", { message: "hi", approve: true });
    expect(hits.dualv1).toBe(1);
    expect(r).toMatchObject({ status: "succeeded", protocolVersion: "0.3", text: "legacy: hi" });
  });

  it("distinguishes remote, auth, timeout, protocol and input-required outcomes — never fakes success", async () => {
    await importNanda();
    const cases: [typeof echoMode, string, string][] = [
      ["http401", "failed", "authentication_required"],
      ["hang", "failed", "timeout"],
      ["html", "failed", "protocol_error"],
      ["failed", "failed", "remote_error"],
      ["input-required", "input_required", "input_required"],
      ["version-error", "failed", "unsupported_version"],
    ];
    for (const [mode, status, category] of cases) {
      echoMode = mode;
      const r = await run("echo", { message: "x", approve: true });
      expect([mode, r.status, r.error?.category]).toEqual([mode, status, category]);
    }
    echoMode = "message";
    expect(await run("echo", { message: "m", approve: true })).toMatchObject({ status: "succeeded", remoteState: "message", text: "echo: m" });
  });

  it("refuses non-executable agents without contacting them", async () => {
    await importNanda();
    const r = await run("secured", { message: "x", approve: true });
    expect(r).toMatchObject({ status: "not_executable", error: { category: "not_executable", message: expect.stringMatching(/ADAPTER_REQUIRED/) } });
    expect(hits.secured ?? 0).toBe(0);
  });

  it("OAW agents still go through their existing execution plan (CONTINUITY stays executable)", async () => {
    const C = `${P()}/continuity-agentic-web/`;
    const d = (await call("/api/agentify/analyze", { body: { url: C } })).json.draft;
    await call(`/api/agentify/drafts/${d.id}`, { method: "PATCH", body: { reviewed: true } });
    await call(`/api/agentify/drafts/${d.id}/publish`, { body: {} });
    const cont = await byName("CONTINUITY Change Coordinator");
    expect(classifyExecution(cont, new Set(), { requireHttps: false }).state).toBe("EXECUTABLE_NOW");
    const r = await run("CONTINUITY Change Coordinator", { capabilityId: "oaw.continuity-coordinator.network", approve: true });
    expect(r).toMatchObject({ status: "handoff_ready", protocol: "open-agentic-web", plan: { executionSource: "original-url", loadable: true, frontMan: "continuity_orchestrator" } });
    // Its provider-page site actions stay non-executable remotely.
    const commit = await run("CONTINUITY Change Coordinator", { capabilityId: "oaw.continuity-coordinator.commit-prepared-change-package", approve: true });
    expect(commit.status).toBe("denied");
  });

  it("test-execution is development-only", async () => {
    await new Promise<void>((r) => api.close(() => r()));
    api = mkApp({ enableTestExecution: false }).listen(0);
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    await importNanda();
    const id = (await byName("echo")).id;
    const r = await fetch(`${base}/api/agents/${id}/test-execution`, { method: "POST", headers: { Authorization: "Bearer t", "Content-Type": "application/json" }, body: "{}" });
    expect(r.status).toBe(404);
  });

  it("re-syncing does not duplicate records", async () => {
    const { source } = await importNanda();
    const before = (await store.agents.listAll(100)).length;
    await call(`/api/agent-sources/${source.id}/sync`, { body: {} });
    expect((await store.agents.listAll(100)).length).toBe(before);
  });
});
