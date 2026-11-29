import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "./app";
import { createMemoryStore } from "./store/memoryStore";
import { html, startServer, testFetchOptions } from "./test/helpers";
import type { AgentifyDraft, AnalyzeStreamEvent, DiscoveryCandidate, RegistryAgent } from "../shared/agentify";

const SITE = html(
  `<header><nav><a href="/flights">Flights</a><a href="/book">Book</a><a href="/contact">Contact us</a></nav></header>
   <h1>Search flights</h1>
   <form><label for="a">From</label><input id="a"><label for="b">To</label><input id="b"><button>Search flights</button></form>
   <h2>Compare fares</h2><a class="btn" href="/book">Book now</a>
   <p>One-way and round trip airfares from every airport for every passenger.</p>`,
  `<title>Skyhop Air | Flights</title><meta name="description" content="Cheap flights">`,
);

let site: Awaited<ReturnType<typeof startServer>>;
let api: Server;
let base: string;
let store: ReturnType<typeof createMemoryStore>;
let siteUrl: string;

const TOKENS: Record<string, string> = { "token-alice": "alice", "token-bob": "bob" };

beforeAll(async () => {
  site = await startServer({
    "/": (_q, r) => {
      r.setHeader("content-type", "text/html");
      r.end(SITE);
    },
    "/empty": (_q, r) => {
      r.setHeader("content-type", "text/html");
      r.end(html("<p>Coming soon</p>"));
    },
  });
  siteUrl = `http://skyhop.test:${site.port}/`;
});
afterAll(async () => {
  await site.close();
  await new Promise<void>((r) => api.close(() => r()));
});

beforeEach(async () => {
  if (api) await new Promise<void>((r) => api.close(() => r()));
  store = createMemoryStore();
  const app = createApp({
    store,
    verifyToken: async (t) => {
      if (!TOKENS[t]) throw new Error("bad token");
      return { uid: TOKENS[t] };
    },
    publicBaseUrl: "http://localhost:5173",
    fetchOptions: testFetchOptions(site.port, { "skyhop.test": "127.0.0.1", "intranet-site.test": "10.1.1.1" }),
    maxExtraPages: 0,
  });
  api = app.listen(0);
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response | Promise<Response>): Promise<any> => (await r).json();

const call = (path: string, opts: { method?: string; token?: string | null; body?: unknown; ndjson?: boolean } = {}) =>
  fetch(`${base}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      ...(opts.token === null ? {} : { Authorization: `Bearer ${opts.token ?? "token-alice"}` }),
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.ndjson ? { Accept: "application/x-ndjson" } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });

async function analyze(url = siteUrl, token = "token-alice", extra: Record<string, unknown> = {}): Promise<AgentifyDraft> {
  const r = await call("/api/agentify/analyze", { token, body: { url, ...extra } });
  const j = await body(r);
  if (!j.draft) throw Object.assign(new Error(j.message), j);
  return j.draft;
}
const PRICE = { type: "per-task", amount: 2.5, currency: "usd" };
const review = async (id: string, token = "token-alice") =>
  (await body(call(`/api/agentify/drafts/${id}`, { method: "PATCH", token, body: { reviewed: true, pricing: PRICE } }))).draft as AgentifyDraft;
const publish = (id: string, token = "token-alice") => call(`/api/agentify/drafts/${id}/publish`, { token, body: {} });

describe("auth", () => {
  it("rejects API calls without a valid Firebase ID token", async () => {
    expect((await call("/api/agents", { token: null })).status).toBe(401);
    expect((await call("/api/agents", { token: "forged" })).status).toBe(401);
  });
});

describe("analyze", () => {
  it("streams stages and returns a validated draft with real website evidence", async () => {
    const r = await call("/api/agentify/analyze", { body: { url: siteUrl }, ndjson: true });
    const events = (await r.text()).trim().split("\n").map((l) => JSON.parse(l) as AnalyzeStreamEvent);
    expect(events.filter((e) => e.type === "stage").map((e) => (e as { stage: string }).stage)).toEqual([
      "VERIFYING_WEBSITE", "PROBING_AGENTIC_ARTIFACTS", "ANALYZING_WEBSITE", "DISCOVERING_CAPABILITIES", "GENERATING_AGENT", "VALIDATING_NETWORK",
    ]);
    const draft = (events.at(-1) as { draft: AgentifyDraft }).draft;
    expect(draft.website).toMatchObject({ reachable: true, httpStatus: 200, finalUrl: siteUrl, title: "Skyhop Air | Flights" });
    expect(draft.businessName).toBe("Skyhop Air");
    expect(draft.status).toBe("VALIDATED");
    expect(draft.checks.oawNetwork.state).toBe("pass");
    expect(draft.checks.agentPassRecord.state).toBe("pass");
    expect(draft.checks.execution.state).toBe("na");
    expect(draft.verificationStatus).toBe("PARTIALLY_VERIFIED");
    const book = draft.capabilities.find((c) => c.id === "travel.flight.book")!;
    expect(book).toMatchObject({ mode: "transaction", requiresApproval: true, executable: false });
  });

  it.each([
    ["flightboosssss2322323kingapp.com", "DNS_FAILED"],
    ["http://localhost/", "BLOCKED_ADDRESS"],
    [`http://intranet-site.test:${0}/`, "BLOCKED_ADDRESS"],
    ["javascript:alert(1)", "UNSUPPORTED_SCHEME"],
  ])("refuses %s with %s and creates no draft", async (url, expected) => {
    const u = url.replace(":0/", `:${site.port}/`);
    const r = await call("/api/agentify/analyze", { body: { url: u } });
    expect(r.status).toBe(422);
    expect((await body(r)).code).toBe(expected);
  });

  it("reports NO_CAPABILITIES for a verified site with nothing actionable", async () => {
    const r = await call("/api/agentify/analyze", { body: { url: `http://skyhop.test:${site.port}/empty` } });
    expect(await body(r)).toMatchObject({ code: "NO_CAPABILITIES" });
  });
});

describe("pricing", () => {
  const patch = (id: string, pricing: unknown) => call(`/api/agentify/drafts/${id}`, { method: "PATCH", body: { pricing } });

  it("blocks publishing until the owner sets pricing", async () => {
    const d = await analyze();
    await call(`/api/agentify/drafts/${d.id}`, { method: "PATCH", body: { reviewed: true } });
    const r = await body(publish(d.id));
    expect(r.message).toMatch(/pricing/);
    expect((await patch(d.id, PRICE)).status).toBe(200);
    expect((await body(publish(d.id))).agent.pricing).toEqual({ type: "per-task", amount: 2.5, currency: "USD", source: "business-owner" });
  });

  it("forces the source server-side and rejects invalid or reserved pricing", async () => {
    const d = await analyze();
    const set = async (p: unknown) => (await body(patch(d.id, p))).draft?.pricing;
    expect(await set({ type: "free", source: "platform" })).toEqual({ type: "free", source: "publisher" });
    expect(await set({ type: "subscription", amount: 9.999, currency: "eur", interval: "month", source: "publisher" })).toEqual({
      type: "subscription", amount: 10, currency: "EUR", interval: "month", source: "business-owner",
    });
    expect(await set({ type: "quote-required" })).toEqual({ type: "quote-required", source: "business-owner" });
    for (const bad of [{ type: "unspecified", source: "external" }, { type: "per-task", amount: 0, currency: "USD" }, { type: "per-task", amount: 5, currency: "dollars" },
      { type: "subscription", amount: 5, currency: "USD", interval: "week" }, { type: "per-task", amount: 1e9, currency: "USD" }, "free"]) {
      const r = await patch(d.id, bad);
      expect(r.status).toBe(422);
      expect((await body(r)).code).toBe("INVALID_PRICING");
    }
  });
});

describe("publish gates", () => {
  it("denies publishing before review, then allows it", async () => {
    const draft = await analyze();
    const r = await publish(draft.id);
    expect(r.status).toBe(422);
    expect((await body(r)).message).toMatch(/Review/);
    await review(draft.id);
    expect((await publish(draft.id)).status).toBe(200);
  });

  it("denies publishing when artifact validation fails (server re-validates)", async () => {
    const draft = await review((await analyze()).id);
    const stored = (await store.drafts.get(draft.id))!;
    (stored.artifacts!.network.tools as { tools: string[] }[])[0].tools = ["missing_agent"];
    await store.drafts.put(stored);
    const r = await publish(draft.id);
    expect(r.status).toBe(422);
    expect((await body(r)).message).toMatch(/failed validation/);
    expect(await store.agents.get(draft.definition!.agent.id)).toBeNull();
  });

  it("requires the authenticated owner", async () => {
    const draft = await review((await analyze()).id);
    expect((await publish(draft.id, "token-bob")).status).toBe(404);
    expect((await call(`/api/agentify/drafts/${draft.id}/publish`, { token: null, body: {} })).status).toBe(401);
  });

  it("never publishes demo-mode drafts", async () => {
    const r = await call("/api/agentify/analyze", { body: { demo: true } });
    const { draft } = await body(r);
    expect(draft.demo).toBe(true);
    expect(draft.checks.website.state).toBe("na");
    await review(draft.id);
    const p = await publish(draft.id);
    expect(p.status).toBe(422);
    expect((await body(p)).message).toMatch(/Demo/);
  });

  it("review edits cannot add capabilities, change modes or claim executability", async () => {
    const draft = await analyze();
    const r = await call(`/api/agentify/drafts/${draft.id}`, {
      method: "PATCH",
      body: { capabilities: [{ id: "travel.flight.book", accepted: true, mode: "read", executable: true }, { id: "bank.transfer", accepted: true }] },
    });
    const updated = (await body(r)).draft as AgentifyDraft;
    expect(updated.capabilities.find((c) => c.id === "travel.flight.book")).toMatchObject({ mode: "transaction", executable: false });
    expect(updated.capabilities.some((c) => c.id === "bank.transfer")).toBe(false);
  });

  it("removing a capability resets review and regenerates artifacts", async () => {
    const draft = await review((await analyze()).id);
    const r = await call(`/api/agentify/drafts/${draft.id}`, { method: "PATCH", body: { capabilities: [{ id: "travel.flight.search", accepted: false }] } });
    const updated = (await body(r)).draft as AgentifyDraft;
    expect(updated.reviewedAt).toBeNull();
    expect(updated.definition!.capabilities.map((c) => c.id)).not.toContain("travel.flight.search");
  });

  it("prevents a second account from taking over a published website's agent", async () => {
    await publish((await review((await analyze()).id)).id);
    const bobs = await review((await analyze(siteUrl, "token-bob")).id, "token-bob");
    expect((await publish(bobs.id, "token-bob")).status).toBe(409);
  });
});

describe("Agentify → AgentMarket → LifeMission (one data path)", () => {
  it("publishes, appears in the market, is found by capability, and is discoverable by LifeMission", async () => {
    const draft = await review((await analyze()).id);
    const tested = (await body(call(`/api/agentify/drafts/${draft.id}/test`, { body: {} }))).draft as AgentifyDraft;
    expect(tested.checks.networkLoad.state).toBe("pass");

    const pub = (await body(publish(draft.id))).agent as RegistryAgent & { ownedByYou: boolean };
    expect(pub).toMatchObject({ status: "PUBLISHED", type: "agentified", integrationLevel: "companion", verificationStatus: "PARTIALLY_VERIFIED", ownedByYou: true });
    expect(pub.executionReadiness.executable).toBe(0);
    expect(pub.ownerUid).toBe("");

    // Firestore record has owner + timestamps + verification
    const stored = (await store.agents.get(pub.id))!;
    expect(stored).toMatchObject({ ownerUid: "alice", sourceWebsite: `http://skyhop.test:${site.port}`, draftId: draft.id });
    expect(stored.publishedAt).toBeTruthy();
    expect(await store.verifications.get(stored.verificationId)).toMatchObject({ status: "PARTIALLY_VERIFIED", networkValid: true });

    // AgentMarket: listing + capability search (another user sees it too)
    const market = (await body(call("/api/agents", { token: "token-bob" }))).agents as RegistryAgent[];
    expect(market.map((a) => a.id)).toContain(pub.id);
    const byCap = (await body(call("/api/agents?q=travel.flight.search", { token: "token-bob" }))).agents as RegistryAgent[];
    expect(byCap.map((a) => a.id)).toEqual([pub.id]);
    expect(((await body(call("/api/agents?q=retail.order.create"))).agents as unknown[]).length).toBe(0);
    const byText = (await body(call("/api/agents?q=skyhop"))).agents as RegistryAgent[];
    expect(byText.map((a) => a.id)).toEqual([pub.id]);

    // LifeMission discovery by capability
    const disc = (await body(call("/api/discovery?capability=travel.flight.search", { token: "token-bob" }))).candidates as DiscoveryCandidate[];
    expect(disc).toHaveLength(1);
    expect(disc[0].agent.id).toBe(pub.id);
    expect(disc[0].capability).toMatchObject({ mode: "read", executable: false });
    expect(disc[0].agentPass.decision).toBe("denied");
    expect((await body(call("/api/discovery?capability=travel.flight.search&executableOnly=1"))).candidates).toEqual([]);

    // AgentPass enforcement on the server
    const evalBook = (await body(call("/api/agentpass/evaluate", { body: { agentId: pub.id, capabilityId: "travel.flight.book", amount: 300 } }))).evaluation;
    expect(evalBook).toMatchObject({ decision: "denied", mode: "transaction", requiresApproval: true, requiresMandate: true });
    expect(evalBook.reasons.join(" ")).toMatch(/not executable/);

    // Public OAW artifacts with CORS
    const m = await fetch(`${base}/oaw/${pub.id}/agent-manifest.json`);
    expect(m.headers.get("access-control-allow-origin")).toBe("*");
    const manifest = await body(m);
    expect(manifest.networks[0].name).toBe("skyhop_air");
    expect((await fetch(`${base}/oaw/${pub.id}/skyhop_air.network.json`)).status).toBe(200);
    expect((await fetch(`${base}/oaw/${pub.id}/../../etc/passwd`)).status).toBe(404);
    expect(store.auditLog.map((e) => e.type)).toEqual(expect.arrayContaining(["agentify.analyzed", "agentify.published", "agentpass.evaluated"]));
  });

  it("does not serve artifacts for unpublished drafts", async () => {
    const draft = await analyze();
    expect((await fetch(`${base}/oaw/${draft.definition!.agent.id}/agent-manifest.json`)).status).toBe(404);
  });
});
