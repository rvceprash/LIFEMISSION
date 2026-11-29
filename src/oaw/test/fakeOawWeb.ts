/**
 * TESTED WITH MOCK: a stub web for the official OAW runtime under jsdom.
 *
 * - `fetch` serves LifeMission's real public/ files at the page origin, the CONTINUITY fixture
 *   (byte-for-byte copy of its published files) at CONTINUITY's real URL, and the four peer
 *   snapshots at their real URLs. Every request is recorded (URL + whether it had Authorization).
 * - Bridge frames: the runtime loads each partner's `bridge/action-bridge.html` in a hidden iframe.
 *   jsdom does not load cross-origin frames, so this stands in for the bridge page the way the
 *   official agentic-web linking tests do: it announces "ready", accepts the channel, and answers
 *   the catalog request with the actions the bridge's manifest shares — none for these sites
 *   (verified live: their bridge manifests name no action module).
 */
// Raw file contents via Vite (the web test project has no Node typings). Keys are repo-relative.
const RAW: Record<string, string> = {
  ...import.meta.glob(["/public/agent-manifest.json", "/public/lifemission.network.json", "/public/links.json"], { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob(["/server/test/fixtures/continuity/*.json"], { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob(["/src/oaw/test/fixtures/peers/*/*.json"], { query: "?raw", import: "default", eager: true }),
};
export const read = (p: string) => {
  const v = RAW[`/${p}`];
  if (typeof v !== "string") throw new Error(`fixture not found: ${p}`);
  return v;
};

export const CONTINUITY_BASE = "https://toskaman.github.io/continuity-agentic-web";
export const CONTINUITY_NETWORK_URL = `${CONTINUITY_BASE}/continuity_coordinator`;
export const PEERS_HOST = "https://gpaschercher-sudo.github.io";
const PEERS: [string, string][] = [
  ["moveco-agentic-peer", "moveco_dispatch"],
  ["permitflow-agentic-peer", "permitflow_advisor"],
  ["homeconnect-agentic-peer", "homeconnect_scheduler"],
  ["powerflow-agentic-peer", "powerflow_grid"],
];

export interface RecordedRequest {
  url: string;
  method: string;
  hasAuthorization: boolean;
}

type Route = { status?: number; body: string; type?: string } | (() => Promise<Response> | Response);

export class FakeOawWeb {
  requests: RecordedRequest[] = [];
  bridgeFrames: string[] = [];
  routes = new Map<string, Route>();
  private observer: MutationObserver | null = null;

  constructor(readonly siteOrigin: string) {
    const json = (body: string): Route => ({ body, type: "application/json" });
    this.routes.set(`${siteOrigin}/agent-manifest.json`, json(read("public/agent-manifest.json")));
    this.routes.set(`${siteOrigin}/lifemission.network.json`, json(read("public/lifemission.network.json")));
    this.routes.set(`${siteOrigin}/links.json`, json(read("public/links.json")));
    const c = "server/test/fixtures/continuity";
    this.routes.set(`${CONTINUITY_BASE}/agent-manifest.json`, json(read(`${c}/agent-manifest.json`)));
    this.routes.set(`${CONTINUITY_BASE}/continuity_coordinator.network.json`, json(read(`${c}/continuity_coordinator.network.json`)));
    this.routes.set(`${CONTINUITY_BASE}/links.json`, json(read(`${c}/links.json`)));
    for (const [site, net] of PEERS) {
      const d = `src/oaw/test/fixtures/peers/${site}`;
      this.routes.set(`${PEERS_HOST}/${site}/agent-manifest.json`, json(read(`${d}/agent-manifest.json`)));
      this.routes.set(`${PEERS_HOST}/${site}/${net}.network.json`, json(read(`${d}/${net}.network.json`)));
      this.routes.set(`${PEERS_HOST}/${site}/links.json`, json(read(`${d}/links.json`)));
    }
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // Browsers normalize "/./x" paths before sending; so does this stub.
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).href;
    const headers = new Headers(init?.headers);
    this.requests.push({ url, method: init?.method ?? "GET", hasAuthorization: headers.has("authorization") });
    const route = this.routes.get(url.split("?")[0]);
    if (!route) return new Response("Not found", { status: 404 });
    if (typeof route === "function") return route();
    return new Response(route.body, { status: route.status ?? 200, headers: { "Content-Type": route.type ?? "text/plain", "Access-Control-Allow-Origin": "*" } });
  };

  /** Stand-in bridge frames (see file comment). */
  installBridge() {
    this.observer = new MutationObserver((records) => {
      for (const r of records)
        for (const node of r.addedNodes) {
          if (!(node instanceof HTMLIFrameElement)) continue;
          const win = node.contentWindow;
          if (!win) continue;
          const origin = new URL(node.src).origin;
          this.bridgeFrames.push(node.src);
          (win as unknown as { postMessage: (d: unknown, o: string, ports?: MessagePort[]) => void }).postMessage = (data, _o, ports) => {
            const d = data as { type?: string };
            if (d?.type !== "connect" || !ports?.[0]) return;
            const port = ports[0];
            port.onmessage = ({ data: m }) => {
              if (m?.type === "catalog") port.postMessage({ id: m.id, ok: true, value: [] });
            };
          };
          setTimeout(() => window.dispatchEvent(new MessageEvent("message", { data: { protocol: "nsdeploy-actions-v1", type: "ready" }, origin, source: win })), 0);
        }
    });
    this.observer.observe(document.body, { childList: true, subtree: true });
  }

  dispose() {
    this.observer?.disconnect();
  }

  urls(filter?: (u: string) => boolean) {
    return this.requests.map((r) => r.url).filter((u) => (filter ? filter(u) : true));
  }
}

/** The official runtime modules, imported from public/runtime exactly as the browser loads them. */
export async function officialRuntime() {
  const load = (f: string) => import(/* @vite-ignore */ new URL(`../../../public/runtime/${f}`, import.meta.url).href);
  const [engine, trace, runner, kernel, hocon] = await Promise.all([load("engine.js"), load("trace.js"), load("runner.js"), load("kernel.js"), load("hocon.js")]);
  return {
    modules: { Engine: engine.Engine, TraceBus: trace.TraceBus, dispatchToolCall: runner.dispatchToolCall, manifestAllowsPeer: engine.manifestAllowsPeer },
    kernel,
    hocon,
  };
}
