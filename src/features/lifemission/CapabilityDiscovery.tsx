import { useState, type FormEvent } from "react";
import { useDemo } from "../../app/providers/DemoProvider";
import { api } from "../../services/api/client";
import type { DiscoveryCandidate, OawExecutionPlan } from "../../../shared/agentify";
import { ExecutionLabel, ModeBadge, VerificationStatusBadge } from "../../components/agent/CapabilityBadges";

const DECISION: Record<DiscoveryCandidate["agentPass"]["decision"], [string, string]> = {
  allowed: ["AgentPass: allowed", ""],
  approval_required: ["AgentPass: approval required", "gold"],
  denied: ["AgentPass: denied", "red"],
};

/** LifeMission queries the same AgentMarket registry by capability — no hard-coded agents. */
export function CapabilityDiscovery() {
  const { logEvent } = useDemo();
  const [capability, setCapability] = useState("travel.flight.search");
  const [candidates, setCandidates] = useState<DiscoveryCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resolutions, setResolutions] = useState<Record<string, OawExecutionPlan | "loading" | string>>({});

  /** AgentMarket record → freshness → ORIGINAL network → AgentPass (execution contract; invocation UI comes next). */
  async function onInvoke(c: DiscoveryCandidate) {
    setResolutions((r) => ({ ...r, [c.agent.id]: "loading" }));
    try {
      const res = await api.executionPlan(c.agent.id, c.capability.id);
      setResolutions((r) => ({ ...r, [c.agent.id]: res }));
      logEvent("LifeMission → Open Agentic Web", `Loaded ${res.networkName} from ${res.networkUrl}: ${res.loadable ? `front man ${res.frontMan}` : "not loadable"}.`);
    } catch (err) {
      setResolutions((r) => ({ ...r, [c.agent.id]: err instanceof Error ? err.message : "Could not load the network." }));
    }
  }

  async function onDiscover(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const found = await api.discover(capability.trim());
      setCandidates(found);
      logEvent("LifeMission → AgentMarket", `Registry discovery for ${capability}: ${found.length} candidate(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discovery failed.");
      setCandidates(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="card">
      <div className="row">
        <h3>Discover agents by capability</h3>
        <span className="badge blue">LIVE REGISTRY</span>
      </div>
      <p className="small muted">LifeMission asks AgentMarket for a capability; AgentPass evaluates each candidate on the server.</p>
      <form className="marketbar" onSubmit={onDiscover}>
        <label htmlFor="disc-cap" className="visually-hidden">
          Capability id
        </label>
        <input id="disc-cap" value={capability} onChange={(e) => setCapability(e.target.value)} placeholder="travel.flight.search" />
        <button type="submit" className="btn primary" disabled={loading || !capability.trim()}>
          {loading ? "Querying…" : "Discover"}
        </button>
      </form>
      {error && <div className="callout small section" role="alert">{error}</div>}
      {candidates && (
        <div className="list section">
          {candidates.map((c) => {
            const [label, cls] = DECISION[c.agentPass.decision];
            return (
              <div key={c.agent.id} className="lineitem">
                <div className="row">
                  <b>{c.agent.name}</b>
                  <VerificationStatusBadge status={c.agent.verificationStatus} />
                </div>
                <div className="row small" style={{ marginTop: 6 }}>
                  <span>
                    <code className="capid">{c.capability.id}</code> <ModeBadge mode={c.capability.mode} />
                  </span>
                  <ExecutionLabel cap={c.capability} />
                </div>
                <div className="small" style={{ marginTop: 6 }}>
                  <span className={`badge ${cls}`}>{label}</span> <span className="muted">{c.agentPass.reasons.join(" ")}</span>
                </div>
                {c.agent.type === "open-agentic-web" && <Invoke c={c} state={resolutions[c.agent.id]} onInvoke={() => onInvoke(c)} />}
              </div>
            );
          })}
          {!candidates.length && <p className="muted small">No published agent provides {capability} yet.</p>}
        </div>
      )}
    </div>
  );
}

function Invoke({ c, state, onInvoke }: { c: DiscoveryCandidate; state: OawExecutionPlan | "loading" | string | undefined; onInvoke: () => void }) {
  const runtimeUrl = c.capability.execution?.runtimeUrl;
  return (
    <div className="small" style={{ marginTop: 8 }}>
      <button type="button" className="btn" disabled={state === "loading"} onClick={onInvoke}>
        {state === "loading" ? "Loading network…" : "Load network from original URL"}
      </button>{" "}
      {runtimeUrl && (
        <a className="btn" href={runtimeUrl} target="_blank" rel="noopener noreferrer">
          Open in {c.agent.providerName}'s runtime ↗
        </a>
      )}
      {typeof state === "string" && state !== "loading" && <div className="muted" role="alert">{state}</div>}
      {state && typeof state === "object" && (
        <div className="muted" role="status" style={{ marginTop: 4 }}>
          {state.loadable
            ? `✓ ${state.networkName} loaded from ${state.networkUrl} · front man ${state.frontMan} · ${state.freshness.reason}`
            : `✕ ${state.freshness.reason} ${state.errors.join(" ")}`}
        </div>
      )}
    </div>
  );
}
