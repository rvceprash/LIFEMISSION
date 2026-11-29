import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../app";
import { createMemoryStore } from "../store/memoryStore";
import { html, startServer, testFetchOptions, type Handler } from "../test/helpers";
import { seedAgents } from "../../src/demo/seed";
import type { RegistryAgent } from "../../shared/agentify";
import type { AgentSource, SourceTestResult, SyncSummary } from "../../shared/sources";

/**
 * AgentMarket source registry + manual sync. The source is a real OAW manifest (built from the
 * CONTINUITY snapshot) whose networks are changed between syncs to exercise every classification.
 */
const FIX = fileURLToPath(new URL("../test/fixtures/continuity/", import.meta.url));
const read = (f: string) => readFileSync(FIX + f, "utf8");
const BASE_MANIFEST = JSON.parse(read("agent-manifest.json"));
const NETWORK = read("continuity_coordinator.network.json");

const net = (name: string, frontMan = "continuity_orchestrator") => ({ ...BASE_MANIFEST.networks[0], name, front_man: frontMan, hocon: `./${name}.network.json` });
let networks: Record<string, unknown>[] = [];
let definitions: Record<string, string> = {};

const json = (body: () => string): Handler => (_q, r) => {
  r.setHeader("content-type", "application/json");
  r.setHeader("access-control-allow-origin", "*");
  r.end(body());
};

let site: Awaited<ReturnType<typeof startServer>>;
let api: Server;
let base: string;
let store: ReturnType<typeof createMemoryStore>;
const host = () => `http://hub.test:${site.port}`;

beforeAll(async () => {
  const routes: Record<string, Handler> = {
    "/hub/": (_q, r) => {
      r.setHeader("content-type", "text/html");
      r.end(html("<h1>Agent hub</h1>"));
    },
    "/hub/agent-manifest.json": json(() => JSON.stringify({ ...BASE_MANIFEST, brand: "Relocation Hub", actions: undefined, networks })),
    "/hub/links.json": json(() => read("links.json")),
    "/plain/": (_q, r) => {
      r.setHeader("content-type", "text/html");
      r.end(html("<h1>Nothing agentic here</h1>"));
    },
  };
  for (const n of ["alpha", "beta", "gamma"]) routes[`/hub/${n}.network.json`] = json(() => definitions[n] ?? NETWORK);
  // CONTINUITY itself, for the cross-path dedup test.
  const C = "/continuity-agentic-web/";
  routes[C] = (_q, r) => {
    r.setHeader("content-type", "text/html");
    r.end(html("<h1>CONTINUITY</h1>"));
  };
  for (const f of ["agent-manifest.json", "continuity_coordinator.network.json", "links.json", "bridge/agent-manifest.json"]) routes[C + f] = json(() => read(f));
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

beforeEach(async () => {
  networks = [net("alpha"), net("beta"), net("gamma", "nobody_here")]; // gamma is invalid (front_man mismatch)
  definitions = {};
  if (api) await new Promise<void>((r) => api.close(() => r()));
  store = createMemoryStore();
  api = createApp({
    store,
    verifyToken: async (t) => ({ uid: t === "token-bob" ? "bob" : "alice" }),
    publicBaseUrl: "http://localhost:5173",
    fetchOptions: testFetchOptions(site.port, { "hub.test": "127.0.0.1", "intranet.test": "10.0.0.8" }),
    maxExtraPages: 0,
    analyzeRateLimit: 1000,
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
const addHub = async (url = `${host()}/hub/`) => call("/api/agent-sources", { body: { name: "Relocation hub", sourceUrl: url, sourceType: "oaw-manifest" } });
const sync = async (id: string) => (await call(`/api/agent-sources/${id}/sync`, { body: {} })).json.sync as SyncSummary;
const byName = (s: SyncSummary) => Object.fromEntries(s.agents.map((a) => [a.network, a.classification]));
const discover = async (cap: string) => (await call(`/api/discovery?capability=${cap}`)).json.candidates as { agent: { id: string } }[];

describe("adding sources", () => {
  it("tests a source server-side and shows what would be imported, writing nothing", async () => {
    const r = await call("/api/agent-sources/test", { body: { sourceUrl: `${host()}/hub/`, sourceType: "oaw-manifest" } });
    const t = r.json.result as SourceTestResult;
    expect(t).toMatchObject({ reachable: true, discovered: 3, valid: 2, invalid: 1, duplicateOf: null, sourceUrl: `${host()}/hub/agent-manifest.json` });
    expect(t.agents.every((a) => a.pricing.type === "unspecified")).toBe(true);
    expect(await store.sources.list()).toEqual([]);
    expect(await store.agents.listPublished(10)).toEqual([]);
  });

  it("adds a valid source and runs the initial import (NEW + INVALID)", async () => {
    const r = await addHub();
    expect(r.status).toBe(200);
    const src = r.json.source as AgentSource;
    expect(src).toMatchObject({ sourceType: "oaw-manifest", enabled: true, syncMode: "manual", lastSyncStatus: "partial", discoveredAgentCount: 3, importedAgentCount: 2, invalidAgentCount: 1, createdBy: "" });
    expect(src.sourceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(byName(r.json.sync)).toEqual({ alpha: "NEW", beta: "NEW", gamma: "INVALID" });
    expect((await store.agents.listPublished(10)).map((a) => a.oaw?.networkName).sort()).toEqual(["alpha", "beta"]); // invalid never listed
  });

  it("rejects invalid, blocked, unsupported and agent-less sources", async () => {
    const bad = async (body: Record<string, unknown>) => (await call("/api/agent-sources", { body: { name: "x", sourceType: "oaw-manifest", ...body } }));
    expect((await bad({ sourceUrl: "ftp://hub.test/x" })).json.code).toBe("UNSUPPORTED_SCHEME");
    expect((await bad({ sourceUrl: "not a url" })).status).toBe(422);
    expect((await bad({ sourceUrl: `http://intranet.test:${site.port}/hub/` })).json.code).toBe("SOURCE_UNREACHABLE"); // SSRF policy
    expect((await bad({ sourceUrl: `${host()}/hub/`, sourceType: "oaw-catalog" })).json.code).toBe("UNSUPPORTED_SOURCE_TYPE");
    expect((await bad({ sourceUrl: `${host()}/plain/` })).json.code).toBe("NO_AGENTS");
    expect((await bad({ name: "", sourceUrl: `${host()}/hub/` })).json.code).toBe("INVALID_NAME");
    expect(await store.sources.list()).toEqual([]);
  });

  it("rejects a duplicate source, even via a different URL for the same manifest", async () => {
    await addHub(`${host()}/hub/`);
    const dup = await addHub(`${host()}/hub/agent-manifest.json?utm=1`);
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe("DUPLICATE_SOURCE");
    expect(await store.sources.list()).toHaveLength(1);
  });
});

describe("manual sync reconciliation", () => {
  it("UNCHANGED, CHANGED, REMOVED and INVALID across syncs, never deleting records", async () => {
    const src = (await addHub()).json.source as AgentSource;
    const first = (await store.agents.listPublished(10)).find((a) => a.oaw?.networkName === "beta")!;

    // UNCHANGED
    const s1 = await sync(src.id);
    expect(byName(s1)).toEqual({ alpha: "UNCHANGED", beta: "UNCHANGED", gamma: "INVALID" });
    expect(s1).toMatchObject({ checked: 3, new: 0, changed: 0, unchanged: 2, removed: 0, invalid: 1 });
    const beta1 = (await store.agents.get(first.id))!;
    expect(beta1.provenance!.lastSeenAt >= first.provenance!.lastSeenAt).toBe(true);
    expect(beta1.provenance!.lastChangedAt).toBe(first.provenance!.lastChangedAt);

    // CHANGED (beta's network definition changes): history preserved.
    const changed = JSON.parse(NETWORK);
    changed.metadata.description = "Beta changed upstream.";
    definitions.beta = JSON.stringify(changed);
    await new Promise((r) => setTimeout(r, 5));
    const s2 = await sync(src.id);
    expect(byName(s2)).toMatchObject({ alpha: "UNCHANGED", beta: "CHANGED" });
    const beta2 = (await store.agents.get(first.id))!;
    expect(beta2.provenance!.contentHashes.definition).not.toBe(first.provenance!.contentHashes.definition);
    expect(beta2.createdAt).toBe(first.createdAt);
    expect(beta2.provenance!.firstSeenAt).toBe(first.provenance!.firstSeenAt);
    expect(beta2.oaw!.importedAt).toBe(first.oaw!.importedAt);
    expect(beta2.provenance!.lastChangedAt > first.provenance!.lastChangedAt).toBe(true);

    // REMOVED (beta no longer listed) + INVALID (alpha's published definition now fails validation).
    // (Changing front_man instead would be a different identity: old REMOVED + new INVALID.)
    const broken = JSON.parse(NETWORK);
    broken.tools[0].name = "renamed_front";
    definitions.alpha = JSON.stringify(broken);
    networks = [net("alpha"), net("gamma", "nobody_here")];
    const s3 = await sync(src.id);
    expect(byName(s3)).toMatchObject({ alpha: "INVALID", beta: "REMOVED", gamma: "INVALID" });
    expect(s3).toMatchObject({ removed: 1, invalid: 2 });
    const beta3 = (await store.agents.get(first.id))!;
    expect(beta3).toMatchObject({ sourceStatus: "removed", availability: { status: "unavailable" }, status: "PUBLISHED" });
    expect(beta3.registrySources!.find((p) => p.sourceId === src.id)).toMatchObject({ status: "removed" });
    expect(beta3.registrySources!.find((p) => p.sourceId === src.id)!.removedAt).toBeTruthy();
    const alphaId = s3.agents.find((a) => a.network === "alpha")!.agentId!;
    expect((await store.agents.get(alphaId))!).toMatchObject({ verificationStatus: "FAILED", sourceStatus: "invalid" });
    expect(await discover("oaw.beta.network")).toEqual([]);
    expect(await discover("oaw.alpha.network")).toEqual([]);
    const plan = (await call(`/api/agents/${first.id}/execution-plan`, { body: { capabilityId: "oaw.beta.network" } })).json.plan;
    expect(plan.loadable).toBe(false);
    expect(plan.agentPass.decision).toBe("denied");

    // Still visible in AgentMarket history via the source.
    const listed = (await call(`/api/agents?sourceId=${src.id}`)).json.agents as RegistryAgent[];
    expect(listed.map((a) => a.oaw?.networkName).sort()).toEqual(["alpha", "beta"]);

    // A later sync with beta back restores it (CHANGED) instead of creating a duplicate.
    networks = [net("alpha"), net("beta")];
    definitions = {};
    const s4 = await sync(src.id);
    expect(byName(s4)).toMatchObject({ alpha: "CHANGED", beta: "CHANGED" });
    expect((await store.agents.listPublished(10)).length).toBe(2);
    expect(await discover("oaw.beta.network")).toHaveLength(1);
  });

  it("changing front_man is a new identity: the old agent is REMOVED, never silently re-pointed", async () => {
    const src = (await addHub()).json.source as AgentSource;
    networks = [net("alpha", "other_front"), net("beta")];
    const s = await sync(src.id);
    expect(s.agents.filter((a) => a.network === "alpha").map((a) => a.classification).sort()).toEqual(["INVALID", "REMOVED"]);
  });

  it("a failed source fetch does not mark agents removed", async () => {
    const src = (await addHub()).json.source as AgentSource;
    await store.sources.put({ ...(await store.sources.get(src.id))!, sourceUrl: `${host()}/missing/agent-manifest.json` });
    const s = await sync(src.id);
    expect(s.status).toBe("failed");
    expect((await store.agents.listPublished(10)).every((a) => a.sourceStatus === "active")).toBe(true);
  });

  it("a disabled source's agents are excluded from discovery, and it cannot be synced", async () => {
    const src = (await addHub()).json.source as AgentSource;
    expect(await discover("oaw.alpha.network")).toHaveLength(1);
    expect((await call(`/api/agent-sources/${src.id}`, { method: "PATCH", body: { enabled: false }, token: "token-bob" })).status).toBe(403);
    await call(`/api/agent-sources/${src.id}`, { method: "PATCH", body: { enabled: false } });
    expect(await discover("oaw.alpha.network")).toEqual([]);
    expect((await call(`/api/agent-sources/${src.id}/sync`, { body: {} })).status).toBe(409);
    expect((await store.agents.listPublished(10))).toHaveLength(2); // not deleted
  });
});

describe("identity, provenance and pricing", () => {
  it("records provenance with the ORIGINAL URLs and leaves external pricing unspecified", async () => {
    const src = (await addHub()).json.source as AgentSource;
    const a = (await store.agents.listPublished(10)).find((x) => x.oaw?.networkName === "alpha")!;
    expect(a).toMatchObject({ type: "open-agentic-web", source: "external", manifestUrl: `${host()}/hub/agent-manifest.json`, networkUrl: `${host()}/hub/alpha`, pricing: { type: "unspecified", source: "external" } });
    expect(a.provenance).toMatchObject({
      manifestUrl: `${host()}/hub/agent-manifest.json`,
      networkUrl: `${host()}/hub/alpha`,
      externalIdentity: `oaw:${host()}/hub/agent-manifest.json#alpha@continuity_orchestrator`,
    });
    expect(a.externalIdentityKey).toBe(`oaw:${host()}/hub/agent-manifest.json#alpha@continuity_orchestrator`);
    expect(a.registrySources).toEqual([
      expect.objectContaining({ type: "agent-source", sourceId: src.id, sourceName: "Relocation hub", sourceType: "oaw-manifest", sourceUrl: `${host()}/hub/agent-manifest.json`, status: "active", removedAt: null }),
    ]);
    expect(a.registrySourceIds).toEqual([src.id]);
    expect(a.provenance!.contentHashes.manifest).toMatch(/^[0-9a-f]{64}$/);
    for (const k of ["firstSeenAt", "lastSeenAt", "lastVerifiedAt", "lastChangedAt"] as const) expect(a.provenance![k]).toBeTruthy();
    expect(a.availability).toMatchObject({ status: "available", checkType: "oaw-network-load", networkLoadPassed: true });
    expect(a.verificationStatus).toBe("PARTIALLY_VERIFIED"); // available + partially verified is valid
    expect((await call("/api/agents")).json.agents.every((x: { ownedByYou: boolean }) => !x.ownedByYou)).toBe(true);
  });

  it("an Agentify import and a source sync of the same agent are ONE record (identity excludes path, user and name)", async () => {
    const C = `${host()}/continuity-agentic-web/`;
    const d = (await call("/api/agentify/analyze", { body: { url: C } })).json.draft;
    await call(`/api/agentify/drafts/${d.id}`, { method: "PATCH", body: { reviewed: true } });
    const imported = (await call(`/api/agentify/drafts/${d.id}/publish`, { body: {} })).json.agent as RegistryAgent;
    const r = await call("/api/agent-sources", { token: "token-bob", body: { name: "Continuity", sourceUrl: `${C}agent-manifest.json`, sourceType: "oaw-manifest" } });
    expect(r.json.sync.agents[0].agentId).toBe(imported.id);
    const all = (await store.agents.listAll(50)).filter((a) => a.manifestUrl === `${C}agent-manifest.json`);
    expect(all).toHaveLength(1);
    expect(all[0].oaw!.importedBy).toBe("alice"); // historical metadata preserved
  });

  it("Demo agents are untouched and never in the registry or discovery", async () => {
    await addHub();
    const ids = new Set((await store.agents.listPublished(50)).map((a) => a.id));
    for (const demo of seedAgents) expect(ids.has(demo.id)).toBe(false);
    for (const demo of seedAgents) for (const cap of Object.keys(demo.capabilityMaturity)) expect(await discover(cap)).toEqual([]);
  });
});

describe("REGRESSION: duplicate CONTINUITY across Agentify and Agent Sources", () => {
  const C = () => `${host()}/continuity-agentic-web/`;
  const CAP = "oaw.continuity-coordinator.network";
  const continuity = async () => (await store.agents.listAll(50)).filter((a) => a.manifestUrl === `${C()}agent-manifest.json`);
  const importViaAgentify = async () => {
    const d = (await call("/api/agentify/analyze", { body: { url: C() } })).json.draft;
    await call(`/api/agentify/drafts/${d.id}`, { method: "PATCH", body: { reviewed: true } });
    const r = await call(`/api/agentify/drafts/${d.id}/publish`, { body: {} });
    expect(r.status).toBe(200);
    return r.json.agent as RegistryAgent;
  };
  const addContinuitySource = async () => {
    const r = await call("/api/agent-sources", { body: { name: "continuity", sourceUrl: C(), sourceType: "oaw-manifest" } });
    expect(r.status).toBe(200);
    return r.json as { source: AgentSource; sync: SyncSummary };
  };

  it("Agentify first, then source: one record with both paths; disable keeps it; removing all paths hides it", async () => {
    // 1–2. Import through Agentify → exactly 1 agent.
    const imported = await importViaAgentify();
    expect(await continuity()).toHaveLength(1);
    // 3–5. Add + sync the continuity source → still exactly 1.
    const { source, sync: first } = await addContinuitySource();
    expect(first).toMatchObject({ checked: 1, new: 0, removed: 0, invalid: 0 });
    expect(first.agents[0].agentId).toBe(imported.id);
    expect(await continuity()).toHaveLength(1);
    // 6. Both provenance paths on the ONE record.
    const [rec] = await continuity();
    expect(rec.id).toBe(imported.id);
    expect(rec.registrySources!.map((p) => [p.type, p.sourceId, p.status])).toEqual([
      ["agentify-import", null, "active"],
      ["agent-source", source.id, "active"],
    ]);
    // 7–8. Sync again → 1 unchanged, still 1 agent.
    const again = await sync(source.id);
    expect(again).toMatchObject({ checked: 1, new: 0, changed: 0, unchanged: 1, removed: 0, invalid: 0 });
    expect(await continuity()).toHaveLength(1);
    // View agents for the source = membership query on the same record.
    expect(((await call(`/api/agents?sourceId=${source.id}`)).json.agents as RegistryAgent[]).map((a) => a.id)).toEqual([imported.id]);
    // 9–10. Disable the source → still discoverable through the active Agentify path.
    await call(`/api/agent-sources/${source.id}`, { method: "PATCH", body: { enabled: false } });
    expect((await discover(CAP)).map((c) => c.agent.id)).toEqual([imported.id]);
    // 11–12. Withdraw the Agentify import too → no active path → not discoverable, record kept.
    expect((await call(`/api/agents/${imported.id}/agentify-import`, { method: "DELETE", token: "token-bob" })).status).toBe(403);
    expect((await call(`/api/agents/${imported.id}/agentify-import`, { method: "DELETE" })).status).toBe(200);
    expect(await discover(CAP)).toEqual([]);
    expect(await continuity()).toHaveLength(1);
    const plan = (await call(`/api/agents/${imported.id}/execution-plan`, { body: { capabilityId: CAP } })).json.plan;
    expect(plan.loadable).toBe(false);
  });

  it("reverse order: source first, then Agentify → still one record with both paths", async () => {
    const { source } = await addContinuitySource();
    expect(await continuity()).toHaveLength(1);
    const imported = await importViaAgentify();
    const all = await continuity();
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(imported.id);
    expect(all[0].registrySources!.map((p) => p.type).sort()).toEqual(["agent-source", "agentify-import"]);
    expect(all[0].registrySourceIds).toEqual([source.id]);
    // Disabling the source alone does not hide it; the Agentify path is active.
    await call(`/api/agent-sources/${source.id}`, { method: "PATCH", body: { enabled: false } });
    expect(await discover(CAP)).toHaveLength(1);
  });

  it("only-provenance disabled source → excluded from LifeMission discovery", async () => {
    const { source } = await addContinuitySource();
    expect(await discover(CAP)).toHaveLength(1);
    await call(`/api/agent-sources/${source.id}`, { method: "PATCH", body: { enabled: false } });
    expect(await discover(CAP)).toEqual([]);
  });

  it("migration merges an existing legacy-id duplicate into the canonical record and archives it", async () => {
    // Reproduce the real Firestore state: an old-scheme Agentify record (oaw-<12 hex>, no identity key,
    // no paths) and a source-synced canonical record for the same identity.
    const imported = await importViaAgentify();
    const legacy: RegistryAgent = {
      ...imported,
      id: "oaw-9ab8ebf17dc0",
      createdAt: "2026-01-01T00:00:00.000Z",
      publishedAt: "2026-01-01T00:00:00.000Z",
      oaw: { ...imported.oaw!, importedAt: "2026-01-01T00:00:00.000Z", importedBy: "alice", lastVerifiedAt: "2026-01-01T00:00:00.000Z" },
    };
    delete legacy.externalIdentityKey;
    delete legacy.registrySources;
    delete legacy.registrySourceIds;
    delete legacy.provenance;
    await store.agents.put(legacy);
    await store.agents.archive((await store.agents.get(imported.id))!, "test-reset", "x"); // canonical starts absent
    const { source } = await addContinuitySource(); // writes the canonical id; heals the legacy duplicate
    const all = await continuity();
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(imported.id);
    expect(all[0].createdAt).toBe("2026-01-01T00:00:00.000Z"); // earliest kept
    expect(all[0].oaw!.importedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(all[0].oaw!.lastVerifiedAt > "2026-01-01").toBe(true); // latest kept
    expect(all[0].registrySources!.map((p) => [p.type, p.sourceId])).toEqual([
      ["agentify-import", null],
      ["agent-source", source.id],
    ]);
    expect(all[0].manifestUrl).toBe(`${C()}agent-manifest.json`);
    expect(store.archived.get("oaw-9ab8ebf17dc0")?.mergedInto).toBe(imported.id);
    expect(store.auditLog.some((e) => e.type === "agent.registry.deduplicated" && (e.detail.mergedIds as string[]).includes("oaw-9ab8ebf17dc0"))).toBe(true);
    expect(await discover(CAP)).toHaveLength(1);
  });

  it("the migration function finds and merges duplicates on its own (dry run first)", async () => {
    const { deduplicateRegistry } = await import("./externalAgents");
    const imported = await importViaAgentify();
    await store.agents.put({ ...imported, id: "oaw-legacy000001", externalIdentityKey: undefined, registrySources: undefined, provenance: undefined } as RegistryAgent);
    const dry = await deduplicateRegistry(store, "2027-01-01T00:00:00.000Z", "system", false);
    expect(dry).toEqual([{ identity: imported.externalIdentityKey, canonicalId: imported.id, ids: expect.arrayContaining([imported.id, "oaw-legacy000001"]) }]);
    expect(await continuity()).toHaveLength(2); // dry run changes nothing
    await deduplicateRegistry(store, "2027-01-01T00:00:00.000Z", "system", true);
    expect(await continuity()).toHaveLength(1);
    expect(await deduplicateRegistry(store, "2027-01-01T00:00:00.000Z", "system", false)).toEqual([]); // idempotent
  });
});
