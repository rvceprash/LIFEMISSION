import { useEffect, useState } from "react";
import { ConsentCard, type PendingConsent } from "../../components/oaw/ConsentCard";
import { Link } from "react-router-dom";
import { api, ApiError, type MarketAgent } from "../../services/api/client";
import type { AgentPassEvaluation } from "../../../shared/agentify";
import {
  LifeMissionOaw,
  OAW_RUNTIME_SOURCE,
  type ObservedPeerCall,
  type OawActivity,
  type OawConsentDecision,
  type OawInvocationResult,
  type OawModelConfig,
  type OawRuntimeModules,
  type OawStatus,
} from "../../oaw/lifemissionOaw";

/** CONTINUITY's own published sample query: read-only, prepares nothing, commits nothing. */
export const DEFAULT_OAW_REQUEST = "Ask MoveCo Express, PermitFlow Civic Prep, HomeConnect Fiber, and PowerFlow Energy what relocation services each offers.";

const STATUS_BADGE: Record<ObservedPeerCall["status"], { label: string; cls: string }> = {
  loading: { label: "loading…", cls: "blue" },
  loaded: { label: "network loaded", cls: "blue" },
  ran: { label: "ran in this browser", cls: "" },
  failed: { label: "failed", cls: "red" },
  skipped: { label: "skipped by runtime limit", cls: "gold" },
  declined: { label: "declined · not contacted", cls: "gold" },
};

function networkCapability(a: MarketAgent) {
  return a.capabilities.find((c) => c.execution?.kind === "oaw-peer-network" && c.executable) ?? null;
}

function Check({ ok, children }: { ok: boolean | null; children: React.ReactNode }) {
  return (
    <div className="row small">
      <span>
        {ok === null ? "…" : ok ? "✓" : "✗"} {children}
      </span>
    </div>
  );
}

/**
 * OAW Lab: LifeMission's own OAW status, a registry peer, and a deliberate "Run OAW test".
 * Nothing external is contacted on page load: only LifeMission's own same-origin files.
 */
export function OawLabPage({ runtimeModules }: { runtimeModules?: OawRuntimeModules } = {}) {
  const [status, setStatus] = useState<OawStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [peers, setPeers] = useState<MarketAgent[] | null>(null);
  const [peerError, setPeerError] = useState<string | null>(null);
  const [peerId, setPeerId] = useState<string>("");
  const [pass, setPass] = useState<AgentPassEvaluation | null>(null);
  const [approved, setApproved] = useState(false);
  const [request, setRequest] = useState(DEFAULT_OAW_REQUEST);
  const [modelMode, setModelMode] = useState<OawModelConfig["mode"]>("runtime-mock");
  const [byok, setByok] = useState({ apiKey: "", router: "", model: "" });
  const [running, setRunning] = useState(false);
  const [consent, setConsent] = useState<PendingConsent | null>(null);
  const [live, setLive] = useState<ObservedPeerCall[]>([]);
  const [result, setResult] = useState<OawInvocationResult | null>(null);
  const [events, setEvents] = useState<OawActivity[]>([]);
  const [saved, setSaved] = useState<string | null>(null);

  // LifeMission's own manifest + network + runtime (same origin). The consent handler declines: this probe never contacts a peer.
  useEffect(() => {
    LifeMissionOaw.init({ modules: runtimeModules, model: { mode: "runtime-mock" }, onConsent: async () => "decline" }).then(
      (o) => setStatus(o.status),
      (e: unknown) => setStatusError(e instanceof Error ? e.message : "The OAW runtime could not load."),
    );
    api.listAgents({}).then(
      (all) => {
        const oaw = all.filter((a) => a.type === "open-agentic-web" && a.oaw?.networkUrl && networkCapability(a));
        setPeers(oaw);
        setPeerId((oaw.find((a) => /continuity/i.test(a.name)) ?? oaw[0])?.id ?? "");
      },
      (e: unknown) => setPeerError(e instanceof ApiError ? e.message : "AgentMarket is unavailable."),
    );
  }, [runtimeModules]);

  const peer = peers?.find((a) => a.id === peerId) ?? null;
  const cap = peer ? networkCapability(peer) : null;
  const networkUrl = peer?.oaw?.networkUrl ?? "";
  const peerOrigin = networkUrl ? new URL(networkUrl).origin : "";
  const allowedByManifest = !!status && status.allowedPeers.includes(peerOrigin);
  const declaredTool = !!status && status.peerTools.some((t) => t.url === networkUrl);

  // AgentPass is LifeMission policy, evaluated on the server (no peer contact).
  useEffect(() => {
    setPass(null);
    setApproved(false);
    if (!peer || !cap) return;
    api.evaluate(peer.id, cap.id).then(setPass, () => setPass({ decision: "denied", reasons: ["AgentPass could not be reached."], agentId: peer.id, capabilityId: cap.id, mode: null, requiresApproval: true, requiresMandate: false }));
  }, [peer, cap]);

  const needsApproval = pass?.decision === "approval_required";
  const canRun = !!status && !!peer && !!cap && !!pass && pass.decision !== "denied" && (!needsApproval || approved) && !!request.trim() && !running && (modelMode === "runtime-mock" || !!byok.apiKey.trim());

  async function run() {
    if (!peer || !cap || !canRun) return;
    setRunning(true);
    setResult(null);
    setLive([]);
    setSaved(null);
    const collected: OawActivity[] = [];
    setEvents([]);
    const model: OawModelConfig = modelMode === "byok" ? { mode: "byok", apiKey: byok.apiKey.trim(), router: byok.router.trim() || undefined, model: byok.model.trim() || undefined } : { mode: "runtime-mock" };
    const executionId = `oaw-${crypto.randomUUID()}`;
    try {
      const oaw = await LifeMissionOaw.init({
        modules: runtimeModules,
        model,
        onConsent: (prompt) => new Promise<OawConsentDecision>((resolve) => setConsent({ prompt, resolve: (d) => (setConsent(null), resolve(d)) })),
        onEvent: (e) => {
          collected.push(e);
          setEvents([...collected]);
        },
        onPeers: setLive,
      });
      const r = await oaw.invokeOawPeer(networkUrl, request, { agentId: peer.id, agentName: peer.name, capabilityId: cap.id, agentPass: pass, approvedByUser: approved });
      setResult(r);
    } catch (e) {
      setResult({ ok: false, text: null, error: { category: "peer_runtime_error", message: e instanceof Error ? e.message : String(e) }, peers: [], loadedUrls: [], modelCalls: 0, modelMode: model.mode, latencyMs: 0, requestedInput: false });
    } finally {
      setRunning(false);
      setConsent(null);
    }
    if (collected.length) {
      try {
        const out = await api.recordOawActivity({ executionId, events: collected.slice(0, 80) });
        setSaved(`Saved ${out.stored} activity events (${executionId}).`);
      } catch (e) {
        setSaved(`Activity was not saved: ${e instanceof Error ? e.message : "error"}`);
      }
    }
  }

  const chain = live.length ? live : result?.peers ?? [];
  const firstHop = chain.filter((p) => p.caller === "LifeMission");
  const nested = chain.filter((p) => p.caller !== "LifeMission");

  return (
    <section>
      <div className="card">
        <div className="row">
          <div>
            <h3>LifeMission OAW</h3>
            <p className="small muted">LifeMission's own published Open Agentic Web site, loaded by the official browser runtime from this origin.</p>
          </div>
          <span className="badge blue">OPEN AGENTIC WEB</span>
        </div>
        {statusError ? (
          <p className="small" role="alert">
            {statusError}
          </p>
        ) : (
          <div aria-label="LifeMission OAW status">
            <Check ok={status ? true : null}>
              manifest loaded {status && <span className="muted">· {status.manifestUrl}</span>}
            </Check>
            <Check ok={status ? true : null}>
              network loaded {status && <span className="muted">· {status.networkUrl} · front agent <b>{status.frontAgent}</b> · agents {status.agents.join(", ")}</span>}
            </Check>
            <Check ok={status ? true : null}>
              browser runtime ready <span className="muted">· {OAW_RUNTIME_SOURCE}</span>
            </Check>
            {status && (
              <p className="small muted" style={{ margin: "6px 0 0" }}>
                Peer policy: closed · allowed_peers {status.allowedPeers.join(", ") || "none"} · default model {status.router.mock ? "runtime mock (browser://mock, no LLM)" : status.router.host}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>Peer from AgentMarket</h3>
        {peerError && <p className="small" role="alert">{peerError}</p>}
        {peers && peers.length === 0 && <p className="small muted">No executable Open Agentic Web agents in AgentMarket.</p>}
        {peers && peers.length > 0 && (
          <div className="form">
            <label htmlFor="oaw-peer">Peer network</label>
            <select id="oaw-peer" value={peerId} onChange={(e) => setPeerId(e.target.value)} disabled={running}>
              {peers.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {peer && (
          <div className="summary small" style={{ marginTop: 10 }} aria-label="Selected peer">
            <div className="row"><span>Peer</span><b>{peer.name}</b></div>
            <div className="row"><span>Publisher</span><b>{peerOrigin}</b></div>
            <div className="row"><span>Protocol</span><b>Open Agentic Web</b></div>
            <div className="row"><span>Network URL (registry, publisher's original)</span><b>{networkUrl}</b></div>
            <div className="row"><span>LifeMission allowed_peers</span><b>{allowedByManifest ? "✓ listed" : "✗ not listed — the runtime will refuse it"}</b></div>
            <div className="row"><span>Front-agent tool</span><b>{declaredTool ? `✓ ${LifeMissionOawLabel(status, networkUrl)}` : "not declared (direct invocation only)"}</b></div>
            <div className="row">
              <span>AgentPass</span>
              <b>{pass ? <span className={`badge ${pass.decision === "allowed" ? "" : pass.decision === "denied" ? "red" : "gold"}`}>{pass.decision}</span> : "…"}</b>
            </div>
            {pass?.reasons[0] && <p className="muted" style={{ margin: "4px 0 0" }}>{pass.reasons[0]}</p>}
            <div className="row"><span>Status</span><b>{!pass ? "…" : pass.decision === "denied" ? "Blocked by AgentPass" : !allowedByManifest ? "Not allowed by LifeMission's manifest" : "Ready"}</b></div>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>Run OAW test</h3>
        <div className="form">
          <label htmlFor="oaw-request">Request sent to the peer</label>
          <textarea id="oaw-request" rows={2} maxLength={2000} value={request} onChange={(e) => setRequest(e.target.value)} disabled={running} />
          <p className="small muted" style={{ margin: "4px 0 0" }}>Default: CONTINUITY's own published sample query. It only asks what services the providers offer; nothing is booked, held or paid.</p>
          <label>Model the networks run on (in this browser)</label>
          <div className="small">
            <label style={{ display: "inline", fontWeight: 400 }}>
              <input type="radio" name="oaw-model" checked={modelMode === "runtime-mock"} onChange={() => setModelMode("runtime-mock")} disabled={running} style={{ width: "auto" }} /> Runtime mock model (no key, no LLM: the runtime calls each tool once and concatenates results)
            </label>
            <br />
            <label style={{ display: "inline", fontWeight: 400 }}>
              <input type="radio" name="oaw-model" checked={modelMode === "byok"} onChange={() => setModelMode("byok")} disabled={running} style={{ width: "auto" }} /> My own provider key (BYOK, kept in memory only)
            </label>
          </div>
          {modelMode === "byok" && (
            <>
              <label htmlFor="oaw-key">Provider API key</label>
              <input id="oaw-key" type="password" autoComplete="off" value={byok.apiKey} onChange={(e) => setByok({ ...byok, apiKey: e.target.value })} disabled={running} />
              <label htmlFor="oaw-router">Provider URL (OpenAI-compatible; empty = manifest byok_router, Otari)</label>
              <input id="oaw-router" value={byok.router} placeholder="https://api.otari.ai/api/v1" onChange={(e) => setByok({ ...byok, router: e.target.value })} disabled={running} />
              <label htmlFor="oaw-model-name">Model (empty = LifeMission's front-agent model)</label>
              <input id="oaw-model-name" value={byok.model} placeholder="alibaba/qwen3.8-flash" onChange={(e) => setByok({ ...byok, model: e.target.value })} disabled={running} />
              <p className="small muted">The key goes only from this browser to that provider, never to LifeMission's server, peers or activity records. LifeMission's server planner key is never used here.</p>
            </>
          )}
          {needsApproval && (
            <label style={{ fontWeight: 400 }}>
              <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} disabled={running} style={{ width: "auto" }} /> I approve LifeMission contacting {peer?.name} for this test (AgentPass: approval required)
            </label>
          )}
        </div>
        <button type="button" className="btn primary" style={{ marginTop: 12 }} disabled={!canRun} onClick={run}>
          {running ? "Running in this browser…" : "Run OAW test"}
        </button>
      </div>

      {(running || result || chain.length > 0) && (
        <div className="card" style={{ marginTop: 14 }} aria-label="OAW execution">
          <h3>Execution</h3>
          <div className="small">
            <b>LifeMission</b> ({status?.frontAgent}) ↓
            {firstHop.map((p) => (
              <div key={p.key} style={{ marginLeft: 16 }}>
                <b>{p.peer}</b> <span className="muted">{p.host}</span> <span className={`badge ${STATUS_BADGE[p.status].cls}`}>{STATUS_BADGE[p.status].label}</span>
                {p.detail && <span className="muted"> · {p.detail}</span>}
              </div>
            ))}
            {nested.length > 0 && (
              <ul style={{ marginLeft: 16 }} aria-label="Observed nested peer hops">
                {nested.map((p) => (
                  <li key={p.key}>
                    {p.caller} → <b>{p.peer}</b> <span className="muted">{p.host}</span> <span className={`badge ${STATUS_BADGE[p.status].cls}`}>{STATUS_BADGE[p.status].label}</span>
                    {p.detail && <span className="muted"> · {p.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">Every hop above comes from the runtime's own trace in this browser. Hops it did not perform are not shown.</p>
          </div>
          {result && (
            <>
              {result.ok ? (
                <p className="small">
                  <span className="badge">Completed</span> {result.latencyMs} ms · {result.modelCalls} model calls · {result.modelMode === "runtime-mock" ? "runtime mock model (no LLM): the text below is the runtime's concatenation of tool results" : "your provider"}
                </p>
              ) : (
                <p className="small" role="alert">
                  <span className="badge red">{result.error?.category}</span> {result.error?.message}
                </p>
              )}
              {result.text && <div className="code small" style={{ maxHeight: 260, overflow: "auto" }}>{result.text}</div>}
              {result.loadedUrls.length > 0 && (
                <div className="small" style={{ marginTop: 8 }}>
                  <b>Network files loaded by this browser</b> (from the runtime trace; links.json and bridge pages also appear in DevTools → Network):
                  <ul>
                    {result.loadedUrls.map((u) => (
                      <li key={u}>{u}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
          {events.length > 0 && (
            <p className="small muted">
              {events.length} OAW activity events{saved ? ` · ${saved}` : ""} · <Link to="/activity">Agent Activity</Link>
            </p>
          )}
        </div>
      )}
      {consent && <ConsentCard pending={consent} />}
    </section>
  );
}

function LifeMissionOawLabel(status: OawStatus | null, url: string) {
  return status?.peerTools.find((t) => t.url === url)?.label ?? url;
}
