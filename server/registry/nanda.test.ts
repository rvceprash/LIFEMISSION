import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../app";
import { createMemoryStore } from "../store/memoryStore";
import { html, startServer, testFetchOptions, type Handler } from "../test/helpers";
import { NandaError, classifyEntry, createNandaClient, normalizeEntry, parseCard } from "./nanda";
import type { RegistryAgent } from "../../shared/agentify";
import type { AgentSource, SourcePreview, SourceTestResult, SyncSummary } from "../../shared/sources";

/**
 * NANDA Index adapter. A local server plays both the NANDA public API (nanda.test) and the
 * publishers it points to (pub.test), using the live API's real shapes (index entries with
 * org.projectnanda extensions, AI Catalog documents, A2A agent cards, MCP server cards).
 */
const FIX = fileURLToPath(new URL("../test/fixtures/continuity/", import.meta.url));
const read = (f: string) => readFileSync(FIX + f, "utf8");

let site: Awaited<ReturnType<typeof startServer>>;
const P = () => `http://pub.test:${site.port}`;
const N = () => `http://nanda.test:${site.port}`;

const ext = (o: Record<string, unknown> = {}) => ({ "org.projectnanda": { status: "active", domainVerified: true, domain: "pub.test", ...o } });
const pub = { identifier: "pub.test", displayName: "Pub Travel", identityType: "dns" };
const entry = (identifier: string, type: string, url: string | null, o: Record<string, unknown> = {}) => ({
  identifier, displayName: identifier.split(":").pop(), type, ...(url ? { url } : {}), tags: [], updatedAt: "2026-06-17T00:00:00Z", publisher: pub, extensions: ext(), ...o,
});
const A2A = "application/a2a-agent-card+json";
const MCP = "application/mcp-server-card+json";
const CAT = "application/ai-catalog+json";

let index: Record<string, unknown>[] = [];
let mode: "ok" | "malformed" | "notjson" | "429-once" | "429-always" | "hang" = "ok";
let hits429 = 0;
let pageCap = 2; // the fake API caps pages at 2 entries, forcing pagination
let cards: Record<string, string> = {};
const a2aCard = (name: string, o: Record<string, unknown> = {}) =>
  JSON.stringify({ name, description: `${name} agent`, url: `https://runtime.pub.test/${name}`, version: "1.0", capabilities: {}, skills: [{ id: "search", name: "Search flights", description: "Find flights" }], provider: { organization: "Pub Travel", url: "https://pub.test" }, ...o });

const defaultIndex = () => [
  entry("urn:air:pub.test:catalog:root", CAT, `${P()}/.well-known/ai-catalog.json`, { extensions: ext({ resolutionRole: "nested-ai-catalog" }) }),
  entry("urn:air:pub.test:agent:direct", A2A, `${P()}/cards/direct.json`),
  entry("urn:air:pub.test:mcp:tools", MCP, `${P()}/cards/mcp.json`),
  entry("urn:air:host.test:personal:someone@example.com", A2A, `${P()}/cards/personal.json`, { extensions: ext({ resolutionRole: "personal-agent-card" }) }),
  entry("urn:air:pub.test:agent:dns-only", A2A, null, { extensions: ext({ resolutionRole: "dns-svcb-pointer", preferredDiscovery: "dns-svcb" }) }),
  entry("urn:air:pub.test:thing:x", "application/x-unknown+json", `${P()}/x.json`),
  entry("urn:air:gone.test:catalog:root", CAT, `${P()}/missing-catalog.json`),
  entry("urn:air:pub.test:agent:broken-card", A2A, `${P()}/cards/missing.json`),
];

const json = (body: () => string, type = "application/json"): Handler => (_q, r) => {
  r.setHeader("content-type", type);
  r.end(body());
};

beforeAll(async () => {
  const routes: Record<string, Handler> = {
    "/api/v1/index": (req, r) => {
      if (mode === "hang") return; // never responds → timeout
      if (mode === "429-always" || (mode === "429-once" && hits429 === 0)) {
        hits429++;
        r.statusCode = 429;
        r.setHeader("retry-after", "1");
        return r.end("{}");
      }
      const u = new URL(req.url!, "http://x");
      const limit = Math.min(Number(u.searchParams.get("limit")), pageCap);
      const offset = Number(u.searchParams.get("offset"));
      r.setHeader("content-type", "application/json; charset=utf-8");
      r.setHeader("x-total-count", String(index.length));
      r.setHeader("x-ratelimit-limit", "120");
      r.setHeader("x-ratelimit-remaining", "119");
      if (mode === "malformed") return r.end(JSON.stringify({ unexpected: true }));
      if (mode === "notjson") return r.end("<html>oops</html>");
      r.end(JSON.stringify(index.slice(offset, offset + limit)));
    },
    "/api/v1/search": json(() => JSON.stringify([entry("urn:air:pub.test:agent:direct", A2A, `${P()}/cards/direct.json`)])),
    "/api/v1/agentic-search": json(() => JSON.stringify({ results: [entry("urn:air:pub.test:agent:direct", A2A, `${P()}/cards/direct.json`)] })),
    "/.well-known/ai-catalog.json": json(
      () =>
        JSON.stringify({
          specVersion: "1.0",
          host: { displayName: "Pub Travel", identifier: "pub.test" },
          entries: [
            { identifier: "urn:air:pub.test:agent:concierge", displayName: "Concierge", type: A2A, url: `${P()}/cards/concierge.json` },
            { identifier: "urn:air:pub.test:agent:direct", displayName: "Direct (also in catalog)", type: A2A, url: `${P()}/cards/direct.json` },
            { identifier: "urn:air:pub.test:oaw:continuity", displayName: "CONTINUITY", type: "application/oaw-agent-manifest+json", url: `${P()}/continuity-agentic-web/agent-manifest.json` },
          ],
        }),
      CAT,
    ),
    "/cards/mcp.json": json(() => cards.mcp ?? JSON.stringify({ name: "Pub Tools", protocol: "mcp", transport: { type: "streamable-http", url: "https://runtime.pub.test/mcp" }, authentication: { type: "oauth2" } }), MCP),
    "/x.json": json(() => "{}"),
  };
  for (const n of ["direct", "concierge", "personal"]) routes[`/cards/${n}.json`] = (_q, r) => {
    if (cards[n] === "404") {
      r.statusCode = 404;
      return r.end("not found");
    }
    r.setHeader("content-type", A2A);
    r.end(cards[n] ?? a2aCard(n));
  };
  const C = "/continuity-agentic-web/";
  routes[C] = (_q, r) => {
    r.setHeader("content-type", "text/html");
    r.end(html("<h1>CONTINUITY</h1>"));
  };
  for (const f of ["agent-manifest.json", "continuity_coordinator.network.json", "links.json", "bridge/agent-manifest.json"]) routes[C + f] = json(() => read(f));
  routes[`${C}site-actions.js`] = json(() => read("site-actions.js"), "application/javascript");
  routes[`${C}bridge/action-bridge.html`] = json(() => read("bridge/action-bridge.html"), "text/html");
  site = await startServer(routes);
});
afterAll(async () => {
  await site.close();
  await new Promise<void>((r) => api.close(() => r()));
});

let api: Server;
let base: string;
let store: ReturnType<typeof createMemoryStore>;
const sleeps: number[] = [];
const fetchOptions = () => testFetchOptions(site.port, { "pub.test": "127.0.0.1", "nanda.test": "127.0.0.1", "nanda2.test": "127.0.0.1" });

beforeEach(async () => {
  index = defaultIndex();
  mode = "ok";
  hits429 = 0;
  pageCap = 2;
  cards = { concierge: undefined as unknown as string };
  delete cards.concierge;
  sleeps.length = 0;
  if (api) await new Promise<void>((r) => api.close(() => r()));
  store = createMemoryStore();
  api = createApp({
    store,
    verifyToken: async (t) => ({ uid: t === "token-bob" ? "bob" : "alice" }),
    publicBaseUrl: "http://localhost:5173",
    fetchOptions: fetchOptions(),
    maxExtraPages: 0,
    analyzeRateLimit: 1000,
    requireHttps: false, // local fixture server is http; production requires https
    sleep: async (ms) => void sleeps.push(ms),
  }).listen(0);
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; json: any }> => {
  const r = await fetch(`${base}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { Authorization: `Bearer ${opts.token ?? "token-alice"}`, ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: r.status, json: await r.json() };
};
const src = (url = N()) => ({ name: "NANDA Index", sourceUrl: url, sourceType: "nanda-registry" });
const testSrc = async (url = N()) => (await call("/api/agent-sources/test", { body: src(url) })).json.result as SourceTestResult;
const addNanda = async (url = N()) => call("/api/agent-sources", { body: src(url) });
const sync = async (id: string) => (await call(`/api/agent-sources/${id}/sync`, { body: {} })).json.sync as SyncSummary;
const agents = async () => store.agents.listAll(500);
const byName = (s: SyncSummary) => Object.fromEntries(s.agents.filter((a) => a.agentId).map((a) => [a.name, a.classification]));

describe("NANDA client", () => {
  it("is reachable and paginates with X-Total-Count", async () => {
    const c = createNandaClient({ baseUrl: N(), fetchOptions: fetchOptions(), requireHttps: false });
    const r = await c.listIndex();
    expect(r.total).toBe(8);
    expect(r.pages).toBe(4); // 8 entries / 2 per page; total count stops the loop
    expect(r.entries.map((e) => e.identifier)).toEqual(defaultIndex().map((e) => e.identifier));
    expect(r.rateLimit).toEqual({ limit: 120, remaining: 119, resetSeconds: null });
  });

  it("does not hardcode the size: follows whatever total the API reports", async () => {
    index = [...defaultIndex(), ...Array.from({ length: 7 }, (_, i) => entry(`urn:air:pub.test:agent:extra${i}`, A2A, `${P()}/cards/direct.json`))];
    const r = await createNandaClient({ baseUrl: N(), fetchOptions: fetchOptions(), requireHttps: false }).listIndex();
    expect(r.entries).toHaveLength(15);
    expect(r.pages).toBe(8);
  });

  it("handles 429 with Retry-After, then gives up gracefully when it persists", async () => {
    mode = "429-once";
    const waits: number[] = [];
    const r = await createNandaClient({ baseUrl: N(), fetchOptions: fetchOptions(), requireHttps: false, sleep: async (ms) => void waits.push(ms) }).listIndex();
    expect(waits).toEqual([1000]);
    expect(r.entries).toHaveLength(8);
    mode = "429-always";
    await expect(createNandaClient({ baseUrl: N(), fetchOptions: fetchOptions(), requireHttps: false, sleep: async () => {} }).listIndex()).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("rejects malformed responses", async () => {
    mode = "malformed";
    await expect(createNandaClient({ baseUrl: N(), fetchOptions: fetchOptions(), requireHttps: false }).listIndex()).rejects.toMatchObject({ code: "MALFORMED" });
    mode = "notjson";
    await expect(createNandaClient({ baseUrl: N(), fetchOptions: fetchOptions(), requireHttps: false }).listIndex()).rejects.toBeInstanceOf(NandaError);
  });

  it("times out instead of hanging", async () => {
    mode = "hang";
    await expect(createNandaClient({ baseUrl: N(), fetchOptions: { ...fetchOptions(), timeoutMs: 300 }, requireHttps: false }).listIndex()).rejects.toMatchObject({ code: "UNREACHABLE" });
  });

  it("requires HTTPS by default", () => {
    expect(() => createNandaClient({ baseUrl: "http://api.nandaindex.org" })).toThrow(/HTTPS/);
  });

  it("exposes search and agentic-search as a discovery provider (not wired to LifeMission)", async () => {
    const p = createNandaClient({ baseUrl: N(), fetchOptions: fetchOptions(), requireHttps: false }).provider();
    expect((await p.search("flights")).map((e) => e.identifier)).toEqual(["urn:air:pub.test:agent:direct"]);
    expect((await p.agenticSearch("book a flight", 5)).map((e) => e.identifier)).toEqual(["urn:air:pub.test:agent:direct"]);
  });

  it("classifies entries truthfully and preserves identifiers exactly", () => {
    const e = normalizeEntry({ identifier: "urn:air:Pub.Test:Agent:MixedCase", type: A2A, url: "https://x/card.json" })!;
    expect(e.identifier).toBe("urn:air:Pub.Test:Agent:MixedCase");
    expect(classifyEntry(e).cls).toBe("a2a-card");
    expect(classifyEntry(normalizeEntry({ identifier: "urn:air:x:personal:a@b.c", type: A2A, url: "https://x" })!).cls).toBe("personal");
    expect(classifyEntry(normalizeEntry({ identifier: "urn:air:x:y", type: "application/zip" })!).cls).toBe("unsupported");
    expect(normalizeEntry({ type: A2A })).toBeNull();
    const bad = parseCard("a2a", "https://x/card.json", JSON.stringify({ description: "no name" }), "t");
    expect(bad.valid).toBe(false);
    expect(parseCard("mcp", "https://x/m.json", JSON.stringify({ name: "M", transport: { url: "https://x/mcp" } }), "t").valid).toBe(true);
    // A2A 1.0: endpoint in supportedInterfaces[].url.
    const v1 = parseCard("a2a", "https://x/a.json", JSON.stringify({ name: "A", version: "1", skills: [], defaultInputModes: [], supportedInterfaces: [{ url: "https://x/a2a", protocolBinding: "JSONRPC" }] }), "t");
    expect(v1).toMatchObject({ valid: true, protocol: "a2a", endpoint: "https://x/a2a" });
    // MCP registry server.json listed as A2A: classified by content, mismatch recorded.
    const mislabeled = parseCard("a2a", "https://x/server-card", JSON.stringify({ $schema: "https://static.modelcontextprotocol.io/schemas/server.schema.json", name: "P", remotes: [{ type: "streamable-http", url: "https://x/mcp" }] }), "t");
    expect(mislabeled).toMatchObject({ valid: true, protocol: "mcp", endpoint: "https://x/mcp" });
    expect(mislabeled.warnings[0]).toMatch(/Listed as A2A/);
  });
});

describe("NANDA source: test, preview, import", () => {
  it("Test source reads only the index and reports entry types; nothing is imported", async () => {
    const t = await testSrc();
    expect(t).toMatchObject({ reachable: true, sourceType: "nanda-registry", sourceUrl: `${N()}/`, discovered: 8 });
    expect(t.registry).toMatchObject({ indexEntries: 8, totalReported: 8, enterpriseCatalogs: 2, directAgentCards: 2, otherSupported: 1, personalEntries: 1, unsupported: 2 });
    expect(await agents()).toEqual([]);
    expect(await store.sources.list()).toEqual([]);
  });

  it("Test source reports an unreachable / rate-limited / malformed NANDA without throwing", async () => {
    mode = "malformed";
    expect(await testSrc()).toMatchObject({ reachable: false, error: expect.stringMatching(/not a list/) });
    mode = "429-always";
    expect(await testSrc()).toMatchObject({ reachable: false, error: expect.stringMatching(/rate limit/) });
  });

  it("Preview resolves downstream discovery and shows normalized agents without writing", async () => {
    const r = await call("/api/agent-sources/preview", { body: { ...src(), limit: 20 } });
    const p = r.json.preview as SourcePreview;
    const by = Object.fromEntries(p.agents.map((a) => [a.name, a]));
    expect(by.concierge).toMatchObject({ status: "compatible", protocols: ["a2a", "nanda"], executionSupported: false, nandaIdentifier: "urn:air:pub.test:catalog:root", publisher: "Pub Travel" });
    expect(by.continuity_coordinator).toMatchObject({ status: "compatible", protocols: ["open-agentic-web", "nanda"], executionSupported: true });
    expect(by["Pub Tools"]).toMatchObject({ status: "compatible", protocols: ["mcp", "nanda"] });
    expect(p.agents.some((a) => /someone@example/.test(a.name + (a.nandaIdentifier ?? "")))).toBe(false); // personal entries never listed
    expect(p.agents.find((a) => a.nandaIdentifier === "urn:air:gone.test:catalog:root")).toMatchObject({ status: "invalid", reason: expect.stringMatching(/catalog unavailable/i) });
    expect(p.agents.find((a) => a.nandaIdentifier === "urn:air:pub.test:agent:broken-card")).toMatchObject({ status: "invalid", reason: expect.stringMatching(/card unavailable/i) });
    expect(p.agents.find((a) => a.nandaIdentifier === "urn:air:pub.test:thing:x")).toMatchObject({ status: "unsupported", reason: expect.stringMatching(/media type/) });
    expect(await agents()).toEqual([]);
  });

  it("Import compatible agents: classifies every entry and imports only resolvable, valid agents", async () => {
    const r = await addNanda();
    expect(r.status).toBe(200);
    const s = r.json.sync as SyncSummary;
    expect(s).toMatchObject({ indexEntries: 8, new: 4, unchanged: 0, removed: 0 });
    expect(s.compatible).toBe(4); // concierge, direct (deduped), continuity, Pub Tools
    expect(s.unsupported).toBe(3); // personal, dns-only, unknown media type
    expect(s.invalid).toBe(2); // missing catalog, missing card (no prior record)
    expect(s.agents.find((a) => /personal agent entries/.test(a.name))).toBeTruthy();
    expect(JSON.stringify(s)).not.toContain("someone@example.com");
    const all = await agents();
    expect(all.map((a) => a.name).sort()).toEqual(["CONTINUITY Change Coordinator", "Pub Tools", "concierge", "direct"]);

    const concierge = all.find((a) => a.name === "concierge")!;
    expect(concierge).toMatchObject({
      type: "a2a-agent",
      protocols: ["a2a", "nanda"],
      execution: { supported: false, protocol: "a2a" },
      availability: { status: "available", checkType: "agent-card-fetch" },
      verificationStatus: "PARTIALLY_VERIFIED",
      pricing: { type: "unspecified", source: "external" },
      manifestUrl: `${P()}/cards/concierge.json`,
      networkUrl: "https://runtime.pub.test/concierge",
      externalIdentityKey: `a2a:${P()}/cards/concierge.json`,
    });
    const path = concierge.registrySources![0];
    expect(path).toMatchObject({ type: "agent-source", sourceType: "nanda-registry", sourceName: "NANDA Index" });
    expect(path.nanda).toMatchObject({
      nandaIdentifier: "urn:air:pub.test:catalog:root",
      entryIdentifier: "urn:air:pub.test:agent:concierge",
      publisher: { identifier: "pub.test", displayName: "Pub Travel", identityType: "dns" },
      domainVerified: true,
      catalogUrl: `${P()}/.well-known/ai-catalog.json`,
      agentCardUrl: `${P()}/cards/concierge.json`,
    });
    expect(concierge.registration?.nanda?.nandaIdentifier).toBe("urn:air:pub.test:catalog:root");
    expect(concierge.oaw).toBeNull(); // never converted into an OAW agent

    // The OAW agent found through a NANDA catalog keeps its OAW identity, plus the NANDA protocol.
    const cont = all.find((a) => a.name === "CONTINUITY Change Coordinator")!;
    expect(cont).toMatchObject({ type: "open-agentic-web", protocols: ["open-agentic-web", "nanda"], execution: { supported: true } });
  });

  it("unsupported (A2A/MCP) agents are listed in AgentMarket but excluded from LifeMission execution", async () => {
    await addNanda();
    const listed = (await call("/api/agents")).json.agents as RegistryAgent[];
    expect(listed.some((a) => a.name === "concierge")).toBe(true);
    expect((await call("/api/discovery?capability=a2a.pub-test.agent")).json.candidates).toEqual([]);
    expect((await call("/api/discovery?capability=a2a.pub-test.search")).json.candidates).toEqual([]);
    const id = listed.find((a) => a.name === "concierge")!.id;
    const plan = await call(`/api/agents/${id}/execution-plan`, { body: {} });
    expect(plan.status).toBe(409);
    expect(plan.json.code).toBe("EXECUTION_UNSUPPORTED");
    // The OAW agent from the same source IS a LifeMission candidate.
    expect((await call("/api/discovery?capability=oaw.continuity-coordinator.network")).json.candidates).toHaveLength(1);
  });
});

describe("NANDA source: reconciliation", () => {
  it("NEW → UNCHANGED → CHANGED → REMOVED, records kept", async () => {
    const { source } = (await addNanda()).json as { source: AgentSource };
    const s1 = await sync(source.id);
    expect(byName(s1)).toMatchObject({ concierge: "UNCHANGED", direct: "UNCHANGED", "Pub Tools": "UNCHANGED", "CONTINUITY Change Coordinator": "UNCHANGED" });
    expect(s1.new).toBe(0);

    cards.concierge = a2aCard("concierge", { version: "2.0" });
    const s2 = await sync(source.id);
    expect(byName(s2)).toMatchObject({ concierge: "CHANGED", direct: "UNCHANGED" });

    // Pub Tools disappears from the live index → REMOVED (not deleted), out of discovery.
    index = index.filter((e) => e.identifier !== "urn:air:pub.test:mcp:tools");
    const s3 = await sync(source.id);
    expect(byName(s3)["Pub Tools"]).toBe("REMOVED");
    const tools = (await agents()).find((a) => a.name === "Pub Tools")!;
    expect(tools).toMatchObject({ sourceStatus: "removed", availability: { status: "unavailable" } });
    expect(tools.registrySources![0]).toMatchObject({ status: "removed" });
  });

  it("an agent card that becomes unavailable is marked unavailable, not removed or deleted", async () => {
    const { source } = (await addNanda()).json as { source: AgentSource };
    cards.direct = "404";
    const s = await sync(source.id);
    expect(s.agents.find((a) => a.name === "direct")).toMatchObject({ classification: "INVALID", reason: expect.stringMatching(/card unavailable/i) });
    const direct = (await agents()).find((a) => a.name === "direct")!;
    expect(direct).toMatchObject({ sourceStatus: "active", availability: { status: "unavailable", checkType: "agent-card-fetch" } });
  });

  it("an agent already in Firestore (Agentify import) gains a NANDA path instead of a duplicate", async () => {
    const C = `${P()}/continuity-agentic-web/`;
    const d = (await call("/api/agentify/analyze", { body: { url: C } })).json.draft;
    await call(`/api/agentify/drafts/${d.id}`, { method: "PATCH", body: { reviewed: true } });
    const imported = (await call(`/api/agentify/drafts/${d.id}/publish`, { body: {} })).json.agent as RegistryAgent;
    const r = await addNanda();
    expect((r.json.sync as SyncSummary).agents.find((a) => a.agentId === imported.id)?.classification).toBe("UNCHANGED");
    const conts = (await agents()).filter((a) => a.manifestUrl === `${C}agent-manifest.json`);
    expect(conts).toHaveLength(1);
    expect(conts[0].registrySources!.map((p) => [p.type, p.sourceType ?? null])).toEqual([
      ["agentify-import", null],
      ["agent-source", "nanda-registry"],
    ]);
    expect(conts[0].registrySources![1].nanda?.nandaIdentifier).toBe("urn:air:pub.test:catalog:root");
    expect(conts[0].protocols).toEqual(["open-agentic-web", "nanda"]);

    // Disabling NANDA keeps it discoverable (Agentify path still active) …
    await call(`/api/agent-sources/${(r.json.source as AgentSource).id}`, { method: "PATCH", body: { enabled: false } });
    expect((await call("/api/discovery?capability=oaw.continuity-coordinator.network")).json.candidates).toHaveLength(1);
  });

  it("two registry sources listing the same agent → one record with two provenance paths", async () => {
    await addNanda(N());
    const second = await addNanda(`http://nanda2.test:${site.port}`);
    expect(second.status).toBe(200);
    const concierge = (await agents()).filter((a) => a.name === "concierge");
    expect(concierge).toHaveLength(1);
    expect(concierge[0].registrySources!.map((p) => p.sourceUrl)).toEqual([`${N()}/`, `http://nanda2.test:${site.port}/`]);
  });

  it("disabling NANDA removes its only-path agents from LifeMission discovery", async () => {
    const { source } = (await addNanda()).json as { source: AgentSource };
    expect((await call("/api/discovery?capability=oaw.continuity-coordinator.network")).json.candidates).toHaveLength(1);
    await call(`/api/agent-sources/${source.id}`, { method: "PATCH", body: { enabled: false } });
    expect((await call("/api/discovery?capability=oaw.continuity-coordinator.network")).json.candidates).toEqual([]);
    expect(await agents()).toHaveLength(4); // kept
  });

  it("an unavailable agent is excluded from LifeMission execution", async () => {
    await addNanda();
    const cont = (await agents()).find((a) => a.name === "CONTINUITY Change Coordinator")!;
    await store.agents.patch(cont.id, { availability: { status: "unavailable", checkedAt: "x", checkType: "oaw-network-load", networkLoadPassed: false, websiteReachable: false, reason: "down" } });
    expect((await call("/api/discovery?capability=oaw.continuity-coordinator.network")).json.candidates).toEqual([]);
  });

  it("a NANDA source is rejected when not HTTPS in production mode", async () => {
    const strict = createApp({ store, verifyToken: async () => ({ uid: "alice" }), publicBaseUrl: "http://localhost:5173", fetchOptions: fetchOptions() }).listen(0);
    const r = await fetch(`http://127.0.0.1:${(strict.address() as AddressInfo).port}/api/agent-sources/test`, {
      method: "POST",
      headers: { Authorization: "Bearer t", "Content-Type": "application/json" },
      body: JSON.stringify(src(N())),
    });
    expect(r.status).toBe(422);
    expect(((await r.json()) as { code: string }).code).toBe("NOT_HTTPS");
    await new Promise<void>((res) => strict.close(() => res()));
  });
});
