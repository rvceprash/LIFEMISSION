// TESTED WITH MOCK. The official runtime (public/runtime, unmodified) runs under jsdom against a stub
// fetch that serves LifeMission's real public/ files and byte-for-byte snapshots of CONTINUITY and its
// four peers at their real URLs. Models: the runtime's own browser://mock. Live verification against
// the publishers is separate (see PROJECT_STATE.md §17).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LifeMissionOaw, LIFEMISSION_FRONT_AGENT, LIFEMISSION_NETWORK, type OawActivity, type OawConsentDecision, type OawConsentPrompt, type OawRuntimeModules } from "./lifemissionOaw";
import { CONTINUITY_BASE, CONTINUITY_NETWORK_URL, FakeOawWeb, PEERS_HOST, officialRuntime, read } from "./test/fakeOawWeb";
import engineSource from "../../public/runtime/engine.js?raw";

const manifest = JSON.parse(read("public/agent-manifest.json"));
const networkText = read("public/lifemission.network.json");
const REQUEST = "Ask MoveCo Express, PermitFlow Civic Prep, HomeConnect Fiber, and PowerFlow Energy what relocation services each offers.";
const APPROVED = { agentId: "oaw-c379a4922a59cbb8", agentName: "CONTINUITY Change Coordinator", capabilityId: "oaw.continuity-coordinator.network", agentPass: { decision: "approval_required" as const }, approvedByUser: true };

let web: FakeOawWeb;
let modules: OawRuntimeModules;
let runtime: Awaited<ReturnType<typeof officialRuntime>>;
const SITE = location.origin;

beforeEach(async () => {
  runtime ??= await officialRuntime();
  modules = runtime.modules as OawRuntimeModules;
  web = new FakeOawWeb(SITE);
  web.installBridge();
  vi.stubGlobal("fetch", web.fetch);
});
afterEach(() => {
  web.dispose();
  vi.unstubAllGlobals();
});

function setup(opts: { consent?: (p: OawConsentPrompt) => OawConsentDecision; model?: Parameters<typeof LifeMissionOaw.init>[0]["model"] } = {}) {
  const events: OawActivity[] = [];
  const prompts: OawConsentPrompt[] = [];
  const init = () =>
    LifeMissionOaw.init({
      siteOrigin: SITE,
      modules,
      model: opts.model ?? { mode: "runtime-mock" },
      onConsent: async (p) => {
        prompts.push(p);
        return opts.consent ? opts.consent(p) : "allow";
      },
      onEvent: (e) => events.push(e),
    });
  return { events, prompts, init };
}

const peerFetches = () => web.urls((u) => !u.startsWith(SITE));

describe("A–D. LifeMission's published OAW artifacts", () => {
  it("A. the manifest follows the official template: one network, closed peer policy, CONTINUITY's origin allowed", () => {
    expect(manifest.brand).toBe("LifeMission");
    expect(manifest.networks).toHaveLength(1);
    expect(manifest.networks[0]).toMatchObject({ name: "lifemission", front_man: "lifemission_orchestrator", hocon: "./lifemission.network.json" });
    expect(manifest.peer_policy.mode).toBe("closed");
    expect(manifest.allowed_peers).toEqual(["https://toskaman.github.io"]);
    expect(manifest.llm_router).toEqual({ base_url: "browser://mock", mock: true, byok_router: "https://api.otari.ai/api/v1" });
    expect(manifest.linking.exports[0]).toMatchObject({ network: "lifemission", front_man: "lifemission_orchestrator" });
    // No site actions are offered, so no bridge is required for callers.
    expect(manifest.actions).toBeUndefined();
  });

  it("B. the network passes the official runtime's validateNetwork with no errors", () => {
    const network = new runtime.kernel.AgentNetwork(runtime.hocon.parseHocon(networkText), LIFEMISSION_NETWORK);
    const v = runtime.kernel.validateNetwork(network);
    expect(v.errors).toEqual([]);
  });

  it("C/D. the front agent lifemission_orchestrator exists and is the network's front man; it declares CONTINUITY as a partner tool", () => {
    const network = new runtime.kernel.AgentNetwork(runtime.hocon.parseHocon(networkText), LIFEMISSION_NETWORK);
    expect(network.findFrontMan()).toBe(LIFEMISSION_FRONT_AGENT);
    expect(manifest.networks[0].front_man).toBe(network.findFrontMan());
    const spec = network.getAgentSpec(LIFEMISSION_FRONT_AGENT);
    expect(spec.tools).toEqual(["mission_planner", CONTINUITY_NETWORK_URL]);
    expect(network.linkLabels[CONTINUITY_NETWORK_URL]).toBe("CONTINUITY Change Coordinator");
  });

  it("the runtime folder is the official copy: Vite serves it unchanged (no LifeMission edits)", () => {
    const engine = engineSource;
    expect(engine.startsWith("// Changed by agentic-web. See README.md in this folder for what changed.")).toBe(true);
    expect(engine).not.toMatch(/lifemission/i);
  });
});

describe("E. runtime initialization", () => {
  it("loads LifeMission's own manifest and network from this origin only and contacts no peer", async () => {
    const { events, prompts, init } = setup();
    const oaw = await init();
    expect(oaw.status).toMatchObject({ network: "lifemission", frontAgent: "lifemission_orchestrator", networkUrl: `${SITE}/lifemission`, router: { host: "browser://mock", mock: true } });
    expect(oaw.status.peerTools).toEqual([{ url: CONTINUITY_NETWORK_URL, label: "CONTINUITY Change Coordinator" }]);
    expect(events.map((e) => e.eventType)).toEqual(["oaw.runtime.initialized", "oaw.manifest.loaded", "oaw.network.loaded"]);
    expect(web.urls()).toEqual([`${SITE}/agent-manifest.json`, `${SITE}/lifemission.network.json`, `${SITE}/links.json`]);
    expect(prompts).toEqual([]);
  });

  it("refuses to start without a consent handler (the runtime would otherwise auto-allow when headless)", async () => {
    await expect(LifeMissionOaw.init({ siteOrigin: SITE, modules, model: { mode: "runtime-mock" }, onConsent: undefined as never })).rejects.toThrow(/consent handler is required/);
  });
});

describe("L/M. LifeMission → CONTINUITY → peers (runtime mock model)", () => {
  it("L. loads CONTINUITY from its publisher URL, runs it in the browser runtime, and observes its nested peer hops", async () => {
    const { events, prompts, init } = setup();
    const oaw = await init();
    const r = await oaw.invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, APPROVED);
    expect(r.ok).toBe(true);
    expect(r.text).toContain("(mock summary)");
    expect(r.modelMode).toBe("runtime-mock");
    // G. Fetched from the publisher's own URLs, not from a local copy.
    expect(peerFetches()).toEqual(
      expect.arrayContaining([`${CONTINUITY_BASE}/agent-manifest.json`, `${CONTINUITY_BASE}/continuity_coordinator.network.json`, `${CONTINUITY_BASE}/links.json`]),
    );
    expect(web.bridgeFrames).toContain(`${CONTINUITY_BASE}/bridge/action-bridge.html`);
    const hop = (caller: string, peer: RegExp) => r.peers.find((p) => p.caller === caller && peer.test(p.peer));
    expect(hop("LifeMission", /CONTINUITY/)?.status).toBe("ran");
    for (const name of [/MoveCo/, /PermitFlow/, /HomeConnect/]) expect(hop("CONTINUITY Change Coordinator", name)?.status).toBe("ran");
    // The runtime's per-message limit (4 partner calls) leaves PowerFlow skipped: LifeMission → CONTINUITY used one.
    expect(hop("CONTINUITY Change Coordinator", /PowerFlow/)).toMatchObject({ status: "skipped", detail: expect.stringMatching(/limit of 4/) });
    expect(peerFetches().some((u) => u.includes("powerflow"))).toBe(false);
    // Each cross-origin hop got its own consent card, CONTINUITY's first.
    expect(prompts[0]).toMatchObject({ peerLabel: "CONTINUITY Change Coordinator", peerHost: "toskaman.github.io", requestChars: REQUEST.length });
    expect(prompts.map((p) => p.peerLabel)).toEqual(expect.arrayContaining(["MoveCo Express", "PermitFlow Civic Prep", "HomeConnect Fiber", "PowerFlow Energy"]));

    // M. Activity trace, in order.
    const types: string[] = events.map((e) => e.eventType);
    const order = ["oaw.runtime.initialized", "oaw.manifest.loaded", "oaw.network.loaded", "oaw.peer.requested", "agentpass.decision", "oaw.execution.started", "oaw.consent.requested", "oaw.consent.granted", "oaw.peer.network.loaded", "oaw.peer.observed", "oaw.execution.completed"];
    let last = -1;
    for (const t of order) {
      const i = types.indexOf(t, last + 1);
      expect(i, t).toBeGreaterThan(last);
      last = i;
    }
    expect(types).toContain("oaw.peer.skipped");
    expect(events.find((e) => e.eventType === "oaw.peer.network.loaded")).toMatchObject({ networkUrl: CONTINUITY_NETWORK_URL, origin: "toskaman.github.io" });
  });

  it("the user can reach PowerFlow by declining the other partners' cards (declines do not use the call budget)", async () => {
    const allow = new Set(["CONTINUITY Change Coordinator", "PowerFlow Energy"]);
    const { init } = setup({ consent: (p) => (allow.has(p.peerLabel) ? "allow" : "decline") });
    const r = await (await init()).invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, APPROVED);
    expect(r.ok).toBe(true);
    expect(r.peers.find((p) => /PowerFlow/.test(p.peer) && p.caller === "CONTINUITY Change Coordinator")?.status).toBe("ran");
    expect(peerFetches().filter((u) => /moveco|permitflow|homeconnect/.test(u))).toEqual([]);
  });
});

describe("F. generic peer invocation", () => {
  it("runs any published network whose origin LifeMission allows, by URL", async () => {
    const base = "https://toskaman.github.io/test-echo";
    web.routes.set(`${base}/agent-manifest.json`, { body: JSON.stringify({ brand: "Echo", networks: [{ name: "echo_net", front_man: "echo", hocon: "./echo_net.network.json" }] }) });
    web.routes.set(`${base}/echo_net.network.json`, {
      body: JSON.stringify({ tools: [{ name: "echo", function: { description: "Echo", parameters: { type: "object", properties: { request: { type: "string" } }, required: ["request"] } }, instructions: "Echo the request.", tools: [] }] }),
    });
    const { prompts, init } = setup();
    const r = await (await init()).invokeOawPeer(`${base}/echo_net`, "hello", { agentName: "Echo", agentPass: { decision: "allowed" }, approvedByUser: false });
    expect(r.ok).toBe(true);
    expect(prompts).toHaveLength(1);
    expect(r.peers[0]).toMatchObject({ caller: "LifeMission", status: "ran", host: "toskaman.github.io" });
  });

  it("refuses an origin that is not in LifeMission's published allowed_peers, before any consent or contact", async () => {
    const { prompts, init } = setup();
    const r = await (await init()).invokeOawPeer("https://kitscout.dev/agent/kitscout_tool_scout", "hello", { agentName: "KitScout", agentPass: { decision: "approval_required" }, approvedByUser: true });
    expect(r.error?.category).toBe("peer_not_allowed");
    expect(prompts).toEqual([]);
    expect(peerFetches()).toEqual([]);
  });
});

describe("H/I. AgentPass and consent gate every peer contact", () => {
  it("H. AgentPass denied: no consent card, no fetch, structured failure", async () => {
    const { events, prompts, init } = setup();
    const r = await (await init()).invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, { ...APPROVED, agentPass: { decision: "denied", reasons: ["Agent verification is FAILED."] } });
    expect(r).toMatchObject({ ok: false, error: { category: "agentpass_denied" } });
    expect(prompts).toEqual([]);
    expect(peerFetches()).toEqual([]);
    expect(events.at(-1)).toMatchObject({ eventType: "oaw.execution.failed", errorCategory: "agentpass_denied" });
  });

  it("H. a missing AgentPass evaluation fails closed; approval_required without the user's approval is refused", async () => {
    const { init } = setup();
    const oaw = await init();
    expect((await oaw.invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, { ...APPROVED, agentPass: null })).error?.category).toBe("agentpass_denied");
    expect((await oaw.invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, { ...APPROVED, approvedByUser: false })).error?.category).toBe("approval_required");
    expect(peerFetches()).toEqual([]);
  });

  it("I. declining the consent card sends nothing to the peer", async () => {
    const { events, prompts, init } = setup({ consent: () => "decline" });
    const r = await (await init()).invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, APPROVED);
    expect(r.error?.category).toBe("consent_declined");
    expect(prompts).toHaveLength(1);
    expect(peerFetches()).toEqual([]);
    expect(events.map((e) => e.eventType)).toContain("oaw.consent.declined");
  });

  it("I. a consent handler that throws counts as a decline", async () => {
    const events: OawActivity[] = [];
    const oaw = await LifeMissionOaw.init({ siteOrigin: SITE, modules, model: { mode: "runtime-mock" }, onConsent: async () => Promise.reject(new Error("closed")), onEvent: (e) => events.push(e) });
    expect((await oaw.invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, APPROVED)).error?.category).toBe("consent_declined");
    expect(peerFetches()).toEqual([]);
  });
});

describe("K. the browser path does not use the Express OAW adapter", () => {
  it("makes no request to LifeMission's API or /oaw routes while running a peer", async () => {
    const { init } = setup();
    await (await init()).invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, APPROVED);
    const own = web.urls((u) => u.startsWith(SITE));
    expect(own.every((u) => /\/(agent-manifest\.json|lifemission\.network\.json|links\.json)$/.test(u))).toBe(true);
    expect(web.urls((u) => /\/api\/|\/oaw\/|:8787/.test(u))).toEqual([]);
  });
});

describe("N. failures are structured", () => {
  it("a peer whose files cannot be fetched (404 / CORS) yields oaw.peer.network.failed and a categorized error", async () => {
    web.routes.set(`${CONTINUITY_BASE}/agent-manifest.json`, () => Promise.reject(new TypeError("Failed to fetch")));
    const { events, init } = setup();
    const r = await (await init()).invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, APPROVED);
    expect(r).toMatchObject({ ok: false, error: { category: "network_unreachable", message: expect.stringMatching(/Failed to fetch/) } });
    expect(events.map((e) => e.eventType)).toEqual(expect.arrayContaining(["oaw.peer.network.failed", "oaw.execution.failed"]));
  });

  it("a peer network that fails the runtime's validation is refused before any model call", async () => {
    web.routes.set(`${CONTINUITY_BASE}/continuity_coordinator.network.json`, { body: JSON.stringify({ tools: [{ name: "x", tools: ["missing_agent"] }] }) });
    const { init } = setup();
    const r = await (await init()).invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, APPROVED);
    expect(r.error?.category).toBe("validation_failed");
    expect(r.modelCalls).toBe(0);
  });

  it("rejects invalid input without contacting anything", async () => {
    const { init } = setup();
    const oaw = await init();
    expect((await oaw.invokeOawPeer("not a url", REQUEST, APPROVED)).error?.category).toBe("invalid_request");
    expect((await oaw.invokeOawPeer(CONTINUITY_NETWORK_URL, "   ", APPROVED)).error?.category).toBe("invalid_request");
    expect(peerFetches()).toEqual([]);
  });
});

describe("O. credentials stay at the provider boundary", () => {
  it("a BYOK key is sent only to the chosen provider and never appears in activity events", async () => {
    const KEY = "sk-test-NOT-A-REAL-KEY-1234567890";
    web.routes.set("https://router.test/v1/chat/completions", () => new Response(JSON.stringify({ error: { message: "invalid key" } }), { status: 401 }));
    const { events, init } = setup({ model: { mode: "byok", apiKey: KEY, router: "https://router.test/v1", model: "test-model" } });
    const oaw = await init();
    expect(oaw.status.router).toEqual({ host: "router.test", mock: false });
    const r = await oaw.invokeOawPeer(CONTINUITY_NETWORK_URL, REQUEST, APPROVED);
    expect(r.ok).toBe(false);
    const withAuth = web.requests.filter((q) => q.hasAuthorization).map((q) => new URL(q.url).host);
    expect(withAuth.length).toBeGreaterThan(0);
    expect(new Set(withAuth)).toEqual(new Set(["router.test"]));
    const dump = JSON.stringify(events);
    expect(dump).not.toContain(KEY);
    expect(dump).not.toMatch(/authorization/i);
    // Request text is never put in activity records (only its length).
    expect(dump).not.toContain(REQUEST);
    expect(peerFetches().filter((u) => u.includes(PEERS_HOST))).toEqual([]);
  });
});
