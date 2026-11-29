/**
 * LifeMission as an Open Agentic Web participant: the browser side.
 *
 * Everything here runs in the visitor's browser on the OFFICIAL agentic-web runtime, served
 * unmodified from `/runtime/` (public/runtime, cognizant-ai-labs/agentic-web @90d561d). LifeMission's
 * own manifest (`/agent-manifest.json`) and network (`/lifemission.network.json`) are loaded by
 * `Engine.loadTop()`, exactly as on any agentified site.
 *
 * `invokeOawPeer` hands a request to a peer network the same way the runtime does when a front
 * agent calls a partner tool: the runtime's own `dispatchToolCall` with a `remote` entry. So the
 * runtime asks for consent (its `onConsent` hook) before ANY contact, enforces this site's
 * published `allowed_peers`, applies its per-message limits, fetches the peer's published files
 * directly from the peer's origin, validates them and runs the peer's network in this browser.
 * Nested hops (a peer calling its own partners) go through the same code and the same consent hook.
 *
 * Express is not involved in any of that. The backend only receives the sanitized activity trace
 * afterwards (POST /api/activity/oaw) and provides AgentPass decisions beforehand.
 *
 * Model boundary: the runtime calls the model from the browser. Without a visitor key it uses the
 * runtime's built-in `browser://mock` model (manifest llm_router.base_url). With a key the visitor
 * typed in, it goes ONLY to the provider router the visitor chose (default: the manifest's
 * byok_router). The server's planner key is never sent to the browser.
 */
import type { AgentPassDecision, OawActivityType, OawErrorCategory } from "../../shared/agentify";

export const LIFEMISSION_NETWORK = "lifemission";
export const LIFEMISSION_FRONT_AGENT = "lifemission_orchestrator";
/** Runtime provenance (see oaw/PROVENANCE.md). */
export const OAW_RUNTIME_SOURCE = "cognizant-ai-labs/agentic-web@90d561d skills/agentify-website/runtime (unmodified)";

// ---------- Minimal typings for the official runtime's JS modules ----------

export interface OawTraceEvent {
  phase: "start" | "update" | "end" | "note";
  kind: string;
  id?: string;
  parent?: string | null;
  status?: string;
  durationMs?: number;
  [k: string]: unknown;
}
interface TraceBusLike extends EventTarget {
  spans: Map<string, Record<string, unknown>>;
  events: OawTraceEvent[];
  start(kind: string, fields?: Record<string, unknown>): string;
  end(id: string, fields?: Record<string, unknown>): void;
  fail(id: string, error: unknown): void;
}
interface NetworkLike {
  name: string;
  config: { tools?: { name: string; tools?: unknown[] }[] };
  linkLabels?: Record<string, string>;
  findFrontMan(): string;
  getAgentSpec(name: string): { tools?: unknown[] } | null;
}
interface TopLike {
  network: NetworkLike;
  base: string;
  bundleUrl: string | null;
  integrity: string | null;
  manifest: OawManifest;
  llm: { baseUrl: string; mock: boolean };
}
interface EngineLike {
  top: TopLike | null;
  /** The runtime's cache of compiled peer sessions (RemoteRegistry). */
  registry?: { cache?: Map<string, { network?: NetworkLike; brand?: string }> };
  onConsent: ((info: RuntimeConsentInfo) => Promise<OawConsentDecision>) | null;
  loadTop(): Promise<{ network: NetworkLike; manifest: OawManifest; validation: { errors: string[]; warnings: string[] } }>;
  _makeCtx(opts: Record<string, unknown>): unknown;
}
interface RuntimeConsentInfo {
  kind: "network" | "mcp";
  phase?: string;
  peerLabel: string;
  peerOrigin: string;
  requestText: string;
}
export interface OawManifest {
  brand?: string;
  networks: { name: string; front_man?: string; hocon: string; description?: string }[];
  llm_router?: { base_url?: string; mock?: boolean; byok_router?: string };
  allowed_peers?: string[];
  peer_policy?: { mode?: string };
}

export interface OawRuntimeModules {
  Engine: new (opts: Record<string, unknown>) => EngineLike;
  TraceBus: new () => TraceBusLike;
  dispatchToolCall: (ctx: unknown, entry: Record<string, unknown>, args: Record<string, unknown>, parentSpan: string, chain: string[]) => Promise<unknown>;
  manifestAllowsPeer: (target: string, manifest: OawManifest) => boolean;
}

/** Imports the official runtime from this site's own `/runtime/` folder (the same files peers load). */
export async function loadOfficialRuntime(siteOrigin: string = location.origin): Promise<OawRuntimeModules> {
  const base = `${siteOrigin.replace(/\/$/, "")}/runtime`;
  const [engine, trace, runner] = await Promise.all([
    import(/* @vite-ignore */ `${base}/engine.js`),
    import(/* @vite-ignore */ `${base}/trace.js`),
    import(/* @vite-ignore */ `${base}/runner.js`),
  ]);
  return { Engine: engine.Engine, TraceBus: trace.TraceBus, dispatchToolCall: runner.dispatchToolCall, manifestAllowsPeer: engine.manifestAllowsPeer };
}

// ---------- LifeMission-facing types ----------

/** "runtime-mock": the runtime's deterministic browser://mock model (no LLM, no key). "byok": the visitor's own key. */
export type OawModelConfig = { mode: "runtime-mock" } | { mode: "byok"; apiKey: string; router?: string; model?: string };

export type OawConsentDecision = "allow" | "always" | "decline";
export interface OawConsentPrompt {
  kind: "network" | "mcp";
  /** The label the CALLING network published for the peer (link_labels). */
  peerLabel: string;
  peerHost: string;
  /** What the runtime's consent card shows: the first 140 characters of the request. */
  requestPreview: string;
  requestChars: number;
}

/** One OAW activity record. Never contains request text, answers, keys or headers. */
export interface OawActivity {
  eventType: OawActivityType;
  actor: string;
  target?: string | null;
  summary: string;
  status: string;
  agentId?: string;
  agentName?: string;
  capabilityId?: string;
  networkUrl?: string | null;
  origin?: string | null;
  errorCategory?: OawErrorCategory | null;
  startedAt: string;
  completedAt?: string | null;
  latencyMs?: number | null;
}

/** A peer hop the runtime performed, as observed in its own trace (never inferred from answers). */
export interface ObservedPeerCall {
  key: string;
  caller: string;
  peer: string;
  url: string;
  host: string;
  depth: number;
  status: "loading" | "loaded" | "ran" | "failed" | "skipped" | "declined";
  fetchedUrls: string[];
  latencyMs: number | null;
  detail: string | null;
  /** The runtime's own preview of this network's answer (remote_call `responsePreview`, ≤300 chars). */
  answerPreview: string | null;
}

export interface OawInvocationContext {
  agentId?: string;
  agentName?: string;
  capabilityId?: string;
  missionId?: string;
  /** LifeMission AgentPass decision for this agent/capability (server-evaluated). Missing = blocked. */
  agentPass: { decision: AgentPassDecision; reasons?: string[] } | null;
  /** The user explicitly approved this request (needed when AgentPass says approval_required). */
  approvedByUser: boolean;
}

export interface OawInvocationResult {
  ok: boolean;
  text: string | null;
  error: { category: OawErrorCategory; message: string } | null;
  peers: ObservedPeerCall[];
  /** Files the runtime fetched, from its own trace (peer manifests and network files), plus LifeMission's own. */
  loadedUrls: string[];
  modelCalls: number;
  modelMode: OawModelConfig["mode"];
  latencyMs: number;
  /** The peer answered with a form/choice asking the user for more input (its CRUSE presentation). */
  requestedInput: boolean;
}

export interface OawStatus {
  siteOrigin: string;
  manifestUrl: string;
  networkUrl: string;
  networkFileUrl: string;
  network: string;
  frontAgent: string;
  agents: string[];
  allowedPeers: string[];
  /** Partner networks the front agent declares in its `tools`, with their published labels. */
  peerTools: { url: string; label: string }[];
  router: { host: string; mock: boolean };
  warnings: string[];
}

export class OawError extends Error {
  constructor(
    public category: OawErrorCategory,
    message: string,
  ) {
    super(message);
  }
}

const REQUEST_MAX = 2000;
const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};
const redact = (s: string) => s.replace(/Bearer\s+\S+/gi, "Bearer [redacted]").replace(/\b(?:sk|otk|pk|rk)[-_][A-Za-z0-9_-]{8,}/gi, "[redacted]").slice(0, 240);

/** Maps runtime failure text to a category. The runtime reports failures as text, not codes. */
export function categorize(message: string): OawErrorCategory {
  if (/declined/i.test(message)) return "consent_declined";
  if (/^Skipped\b|limit|deadline|already consulted|call chain/i.test(message)) return "budget_skipped";
  if (/^Policy:|allowed_peers/i.test(message)) return "peer_not_allowed";
  if (/failed validation|No published network named/i.test(message)) return "validation_failed";
  if (/provider key is required|model is required|AI provider|401|403/i.test(message)) return "model_unavailable";
  if (/Failed to fetch|NetworkError|manifest fetch|fetch \d{3}|Load failed|CORS/i.test(message)) return "network_unreachable";
  return "peer_runtime_error";
}

/** True when a CRUSE presentation contains a form or choice: the agent is asking the user for input. */
export function asksForInput(presentation: unknown): boolean {
  const comps = (presentation as { components?: { kind?: unknown }[] } | null)?.components;
  return Array.isArray(comps) && comps.some((c) => c?.kind === "form" || c?.kind === "choice");
}

export interface LifeMissionOawOptions {
  siteOrigin?: string;
  modules?: OawRuntimeModules;
  model: OawModelConfig;
  /** REQUIRED: the user's decision for each cross-origin hop. There is no auto-allow. */
  onConsent: (prompt: OawConsentPrompt) => Promise<OawConsentDecision>;
  onEvent?: (e: OawActivity) => void;
  onPeers?: (peers: ObservedPeerCall[]) => void;
  now?: () => Date;
}

export class LifeMissionOaw {
  readonly status: OawStatus;
  private peers = new Map<string, ObservedPeerCall>();
  private loadedUrls = new Set<string>();
  private modelCalls = 0;
  private firstHopUrl: string | null = null;

  private constructor(
    private opts: LifeMissionOawOptions,
    private modules: OawRuntimeModules,
    private engine: EngineLike,
    private trace: TraceBusLike,
    status: OawStatus,
  ) {
    this.status = status;
  }

  private static emitter(opts: LifeMissionOawOptions) {
    const now = opts.now ?? (() => new Date());
    return (e: Omit<OawActivity, "startedAt"> & { startedAt?: string }) => opts.onEvent?.({ startedAt: now().toISOString(), ...e, summary: redact(e.summary) });
  }

  /**
   * Loads the official runtime and LifeMission's own published manifest + network (same-origin only).
   * Contacts no peer.
   */
  static async init(opts: LifeMissionOawOptions): Promise<LifeMissionOaw> {
    if (typeof opts.onConsent !== "function") throw new OawError("invalid_request", "An OAW consent handler is required; peers are never contacted without the user's decision.");
    const emit = LifeMissionOaw.emitter(opts);
    const siteOrigin = (opts.siteOrigin ?? location.origin).replace(/\/$/, "");
    const modules = opts.modules ?? (await loadOfficialRuntime(siteOrigin));
    const trace = new modules.TraceBus();
    const byok = opts.model.mode === "byok" ? opts.model : null;
    const engine = new modules.Engine({
      originUrl: siteOrigin,
      trace,
      sandboxWorkerUrl: `${siteOrigin}/runtime/sandbox-worker.js`,
      byokKey: byok?.apiKey ?? "",
      routerOverride: byok?.router ?? "",
      modelOverride: byok?.model ?? "",
    });
    emit({ eventType: "oaw.runtime.initialized", actor: "LifeMission", summary: `Official OAW browser runtime ready (${OAW_RUNTIME_SOURCE})`, status: "ok", origin: siteOrigin });

    let loaded: Awaited<ReturnType<EngineLike["loadTop"]>>;
    try {
      loaded = await engine.loadTop();
    } catch (e) {
      const message = redact(String((e as Error)?.message ?? e));
      emit({ eventType: "oaw.execution.failed", actor: "LifeMission", summary: `Could not load LifeMission's own OAW network: ${message}`, status: "failed", errorCategory: categorize(message) });
      throw new OawError(categorize(message), message);
    }
    const { network, manifest, validation } = loaded;
    const entry = manifest.networks[0];
    const front = network.findFrontMan();
    if (network.name !== LIFEMISSION_NETWORK || front !== LIFEMISSION_FRONT_AGENT) {
      throw new OawError("validation_failed", `Expected network ${LIFEMISSION_NETWORK} with front agent ${LIFEMISSION_FRONT_AGENT}, got ${network.name}/${front}.`);
    }
    const manifestUrl = `${siteOrigin}/agent-manifest.json`;
    const networkFileUrl = new URL(entry.hocon, `${siteOrigin}/`).href;
    const llm = engine.top!.llm;
    const peerTools = (network.getAgentSpec(front)?.tools ?? [])
      .filter((t): t is string => typeof t === "string" && /^https?:\/\//.test(t))
      .map((url) => ({ url, label: network.linkLabels?.[url] ?? url }));
    const status: OawStatus = {
      siteOrigin,
      manifestUrl,
      networkUrl: `${siteOrigin}/${network.name}`,
      networkFileUrl,
      network: network.name,
      frontAgent: front,
      agents: (network.config.tools ?? []).map((t) => t.name),
      allowedPeers: manifest.allowed_peers ?? [],
      peerTools,
      router: { host: llm.baseUrl.startsWith("browser://") ? llm.baseUrl : hostOf(llm.baseUrl), mock: !!llm.mock },
      warnings: validation.warnings ?? [],
    };
    emit({ eventType: "oaw.manifest.loaded", actor: "LifeMission", summary: `Loaded LifeMission agent-manifest.json (${manifest.networks.length} network, peer policy ${manifest.peer_policy?.mode ?? "closed"})`, status: "ok", networkUrl: manifestUrl, origin: siteOrigin });
    emit({
      eventType: "oaw.network.loaded",
      actor: "LifeMission",
      summary: `Validated network ${network.name} · front agent ${front} · ${status.agents.length} agents · model ${status.router.mock ? "runtime mock (no LLM)" : `via ${status.router.host}`}`,
      status: "ok",
      networkUrl: status.networkUrl,
      origin: siteOrigin,
    });

    const inst = new LifeMissionOaw(opts, modules, engine, trace, status);
    trace.addEventListener("event", (ev) => inst.onTrace((ev as CustomEvent<OawTraceEvent>).detail));
    engine.onConsent = (info) => inst.consent(info);
    inst.loadedUrls.add(manifestUrl);
    inst.loadedUrls.add(networkFileUrl);
    return inst;
  }

  private emit(e: Omit<OawActivity, "startedAt"> & { startedAt?: string }) {
    LifeMissionOaw.emitter(this.opts)(e);
  }

  /** The runtime's consent hook. Every cross-origin hop (including nested ones) passes through here. */
  private async consent(info: RuntimeConsentInfo): Promise<OawConsentDecision> {
    const prompt: OawConsentPrompt = {
      kind: info.kind,
      peerLabel: String(info.peerLabel || info.peerOrigin),
      peerHost: String(info.peerOrigin),
      requestPreview: String(info.requestText ?? "").slice(0, 140),
      requestChars: String(info.requestText ?? "").length,
    };
    this.emit({ eventType: "oaw.consent.requested", actor: "OAW runtime", target: prompt.peerLabel, summary: `Consent card shown for ${prompt.peerLabel} (${prompt.peerHost}) · request ${prompt.requestChars} chars`, status: "pending", origin: prompt.peerHost });
    let decision: OawConsentDecision = "decline";
    try {
      decision = await this.opts.onConsent(prompt);
    } catch {
      decision = "decline";
    }
    if (decision !== "allow" && decision !== "always") decision = "decline";
    this.emit({
      eventType: decision === "decline" ? "oaw.consent.declined" : "oaw.consent.granted",
      actor: "User",
      target: prompt.peerLabel,
      summary: decision === "decline" ? `Declined contacting ${prompt.peerHost}; nothing was sent` : `Allowed contacting ${prompt.peerHost}${decision === "always" ? " (always, until reload)" : ""}`,
      status: decision,
      origin: prompt.peerHost,
    });
    if (decision === "decline") {
      // Nothing is fetched after a decline, so the runtime trace has no hop for it: record it here.
      const key = `declined:${prompt.peerHost}:${prompt.peerLabel}`;
      this.peers.set(key, { key, caller: "(asking network)", peer: prompt.peerLabel, url: "", host: prompt.peerHost, depth: 0, status: "declined", fetchedUrls: [], latencyMs: null, detail: "Declined on the consent card; nothing was sent.", answerPreview: null });
      this.publishPeers();
    }
    return decision;
  }

  /** Who made a hop: the nearest enclosing remote_call span (a peer network run), else LifeMission. */
  private callerOf(parent: unknown): { name: string; depth: number } {
    let id = typeof parent === "string" ? parent : null;
    let name: string | null = null;
    let depth = 1;
    for (let guard = 0; id && guard < 500; guard++) {
      const span = this.trace.spans.get(id);
      if (!span) break;
      if (span.kind === "remote_call") {
        name ??= String(span.brand || span.network || span.peerOrigin);
        depth++;
      }
      id = typeof span.parent === "string" ? span.parent : null;
    }
    return { name: name ?? "LifeMission", depth };
  }

  private publishPeers() {
    this.opts.onPeers?.([...this.peers.values()].map((p) => ({ ...p, fetchedUrls: [...p.fetchedUrls] })));
  }

  private onTrace(ev: OawTraceEvent) {
    if (ev.kind === "model_call" && ev.phase === "start") this.modelCalls++;
    if (ev.kind === "remote_fetch" && ev.phase === "start" && typeof ev.url === "string") {
      const { name, depth } = this.callerOf(ev.parent);
      const key = `${name}->${ev.url}`;
      this.peers.set(key, { key, caller: name, peer: this.labelFor(ev.url), url: ev.url, host: String(ev.peerOrigin ?? hostOf(ev.url)), depth, status: "loading", fetchedUrls: [], latencyMs: null, detail: null, answerPreview: null });
      this.publishPeers();
    }
    if (ev.kind === "remote_fetch" && ev.phase === "end" && typeof ev.url === "string") {
      const { name } = this.callerOf(ev.parent);
      const p = this.peers.get(`${name}->${ev.url}`);
      const fetched = ev.fetchedUrls && typeof ev.fetchedUrls === "object" ? Object.values(ev.fetchedUrls as Record<string, string | null>).filter((x): x is string => !!x) : [];
      for (const u of fetched) this.loadedUrls.add(u);
      if (p) {
        p.fetchedUrls = fetched;
        if (typeof ev.brand === "string" && ev.brand) p.peer = ev.brand;
        p.status = ev.status === "ok" ? "loaded" : "failed";
        p.detail = ev.status === "ok" ? null : redact(String(ev.error ?? "load failed"));
        const isFirstHop = p.caller === "LifeMission" && ev.url === this.firstHopUrl;
        if (ev.status === "ok") {
          this.emit(
            isFirstHop
              ? { eventType: "oaw.peer.network.loaded", actor: "OAW runtime", target: p.peer, summary: `Browser fetched and validated ${p.peer}'s published network from ${p.host} (${fetched.length} files)`, status: "ok", networkUrl: ev.url, origin: p.host, latencyMs: ev.durationMs ? Math.round(ev.durationMs) : null }
              : { eventType: "oaw.peer.observed", actor: p.caller, target: p.peer, summary: `${p.caller} → ${p.peer}: network loaded in this browser from ${p.host}`, status: "loaded", networkUrl: ev.url, origin: p.host, latencyMs: ev.durationMs ? Math.round(ev.durationMs) : null },
          );
        } else {
          const category = categorize(p.detail ?? "");
          this.emit({ eventType: isFirstHop ? "oaw.peer.network.failed" : "oaw.peer.observed", actor: isFirstHop ? "OAW runtime" : p.caller, target: p.peer, summary: `${p.caller} → ${p.peer}: load failed (${p.detail})`, status: "failed", networkUrl: ev.url, origin: p.host, errorCategory: category });
        }
        this.publishPeers();
      }
    }
    if (ev.kind === "remote_call" && ev.phase === "end") {
      const { name } = this.callerOf(ev.parent);
      const p = [...this.peers.values()].find((x) => x.caller === name && x.host === ev.peerOrigin && x.url.endsWith(`/${String(ev.network)}`));
      if (p) {
        p.status = ev.status === "ok" ? "ran" : "failed";
        p.latencyMs = ev.durationMs ? Math.round(ev.durationMs) : null;
        if (ev.status !== "ok") p.detail = redact(String(ev.error ?? "run failed"));
        else if (typeof ev.responsePreview === "string") p.answerPreview = ev.responsePreview.slice(0, 300);
        if (p.caller !== "LifeMission") {
          this.emit({ eventType: "oaw.peer.observed", actor: p.caller, target: p.peer, summary: `${p.caller} → ${p.peer}: network ${ev.status === "ok" ? "ran" : "failed"} in this browser`, status: p.status, networkUrl: p.url, origin: p.host, latencyMs: p.latencyMs });
        }
        this.publishPeers();
      }
    }
    if (ev.kind === "composition_limit" && ev.phase === "note" && typeof ev.target === "string") {
      const { name, depth } = this.callerOf(ev.parent);
      const key = `${name}->${ev.target}`;
      const reason = redact(String(ev.reason ?? "runtime limit"));
      this.peers.set(key, { key, caller: name, peer: this.labelFor(ev.target), url: ev.target, host: hostOf(ev.target), depth, status: "skipped", fetchedUrls: [], latencyMs: null, detail: reason, answerPreview: null });
      this.emit({ eventType: "oaw.peer.skipped", actor: name, target: this.labelFor(ev.target), summary: `${name} → ${this.labelFor(ev.target)}: skipped by the runtime (${reason})`, status: "skipped", networkUrl: ev.target, origin: hostOf(ev.target), errorCategory: "budget_skipped" });
      this.publishPeers();
    }
  }

  /** Peer label from any compiled network's link_labels (the caller's published name for it). */
  private labelFor(url: string): string {
    const labels = this.engine.top?.network.linkLabels ?? {};
    if (labels[url]) return labels[url];
    for (const session of this.engine.registry?.cache?.values() ?? []) {
      const l = session.network?.linkLabels;
      if (l?.[url]) return l[url];
    }
    const seg = url.split("/").filter(Boolean);
    return seg[seg.length - 2] ?? hostOf(url);
  }

  /**
   * Generic peer invocation: hands `input` to the OAW network at `peerNetworkUrl` through the
   * official runtime, in this browser. Order: AgentPass (LifeMission policy) → published
   * allowed_peers → runtime consent card → runtime fetch/validate/run → nested hops (own consent).
   */
  async invokeOawPeer(peerNetworkUrl: string, input: string, context: OawInvocationContext): Promise<OawInvocationResult> {
    const t0 = Date.now();
    this.peers.clear();
    this.modelCalls = 0;
    const modelMode = this.opts.model.mode;
    const base = { agentId: context.agentId, agentName: context.agentName, capabilityId: context.capabilityId };
    let requestedInput = false;
    const finish = (ok: boolean, text: string | null, error: OawInvocationResult["error"]): OawInvocationResult => {
      const latencyMs = Date.now() - t0;
      if (ok) this.emit({ ...base, eventType: "oaw.execution.completed", actor: "LifeMission", target: label, summary: `${label} answered in this browser · ${this.modelCalls} model calls (${modelMode === "runtime-mock" ? "runtime mock, no LLM" : "your key"}) · ${[...this.peers.values()].filter((p) => p.caller !== "LifeMission").length} nested peer hops observed`, status: "completed", networkUrl: peerNetworkUrl, origin: hostOf(peerNetworkUrl), latencyMs, completedAt: new Date().toISOString() });
      else this.emit({ ...base, eventType: "oaw.execution.failed", actor: "LifeMission", target: label, summary: `OAW peer invocation stopped: ${error!.message}`, status: "failed", errorCategory: error!.category, networkUrl: peerNetworkUrl, origin: hostOf(peerNetworkUrl), latencyMs, completedAt: new Date().toISOString() });
      return { ok, text, error, peers: [...this.peers.values()], loadedUrls: [...this.loadedUrls], modelCalls: this.modelCalls, modelMode, latencyMs, requestedInput };
    };
    let label = context.agentName ?? hostOf(peerNetworkUrl);

    let url: URL;
    try {
      url = new URL(peerNetworkUrl);
    } catch {
      return finish(false, null, { category: "invalid_request", message: "The peer network URL is not a valid URL." });
    }
    const text = typeof input === "string" ? input.trim() : "";
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !text || text.length > REQUEST_MAX) {
      return finish(false, null, { category: "invalid_request", message: `Need an http(s) peer network URL and a request of 1–${REQUEST_MAX} characters.` });
    }
    const top = this.engine.top!;
    label = top.network.linkLabels?.[peerNetworkUrl] ?? label;
    this.emit({ ...base, eventType: "oaw.peer.requested", actor: "LifeMission", target: label, summary: `${LIFEMISSION_FRONT_AGENT} requests the OAW peer network ${label} · request ${text.length} chars`, status: "requested", networkUrl: peerNetworkUrl, origin: url.host });

    // 1. AgentPass: LifeMission policy for this agent/capability. Fail closed.
    const pass = context.agentPass;
    this.emit({ ...base, eventType: "agentpass.decision", actor: "AgentPass", target: label, summary: pass ? `AgentPass: ${pass.decision}${pass.reasons?.[0] ? ` — ${pass.reasons[0]}` : ""}` : "AgentPass: no evaluation (blocked)", status: pass?.decision ?? "denied", networkUrl: peerNetworkUrl });
    if (!pass || pass.decision === "denied") return finish(false, null, { category: "agentpass_denied", message: `AgentPass blocked ${label}${pass?.reasons?.[0] ? `: ${pass.reasons[0]}` : "."}` });
    if (pass.decision === "approval_required" && !context.approvedByUser) return finish(false, null, { category: "approval_required", message: `AgentPass requires your approval before LifeMission may contact ${label}.` });
    if (pass.decision === "approval_required") this.emit({ ...base, eventType: "agentpass.approval.granted", actor: "User", target: label, summary: `You approved LifeMission contacting ${label}`, status: "approved", networkUrl: peerNetworkUrl });

    // 2. LifeMission's PUBLISHED peer policy (closed: allowed_peers). The runtime re-checks every hop.
    if (!this.modules.manifestAllowsPeer(peerNetworkUrl, top.manifest)) {
      return finish(false, null, { category: "peer_not_allowed", message: `${url.origin} is not in LifeMission's published allowed_peers.` });
    }

    // 3–5. The runtime's own partner-tool path: consent card → per-message limits → fetch-and-run-locally.
    this.firstHopUrl = peerNetworkUrl;
    const chain = [`${top.base}::${top.network.name}`];
    const composition = { remoteCalls: 0, peerCalls: new Map(), maxRemoteCalls: 4, maxCallsPerPeer: 1, agentCalls: 0, maxAgentCalls: 24, deadline: Date.now() + 90_000 };
    const runSpan = this.trace.start("run", { origin: hostOf(top.base), agent: LIFEMISSION_FRONT_AGENT, via: "invokeOawPeer" });
    const ctx = this.engine._makeCtx({ network: top.network, base: top.base, bundleUrl: top.bundleUrl, integrity: top.integrity, manifest: top.manifest, llm: top.llm, slyData: {}, chain, composition, isTop: true, history: [] });
    this.emit({ ...base, eventType: "oaw.execution.started", actor: LIFEMISSION_FRONT_AGENT, target: label, summary: `Handing off to ${label} through the OAW browser runtime (not the Express adapter)`, status: "started", networkUrl: peerNetworkUrl, origin: url.host });
    try {
      const out = await this.modules.dispatchToolCall(ctx, { kind: "remote", url: peerNetworkUrl, label }, { request: text }, runSpan, chain);
      this.trace.end(runSpan, {});
      if (typeof out === "string") {
        // The runtime's own refusal strings: declined, skipped, or the peer's run failed.
        const category = categorize(out);
        return finish(false, null, { category, message: redact(out) });
      }
      const answer = String((out as { text?: unknown })?.text ?? "");
      requestedInput = asksForInput((out as { presentation?: unknown })?.presentation);
      if (!answer.trim()) return finish(false, null, { category: "peer_runtime_error", message: `${label} returned no answer (its agent may have used up its steps).` });
      return finish(true, answer, null);
    } catch (e) {
      this.trace.fail(runSpan, e);
      const message = redact(String((e as Error)?.message ?? e));
      return finish(false, null, { category: categorize(message), message });
    }
  }
}
