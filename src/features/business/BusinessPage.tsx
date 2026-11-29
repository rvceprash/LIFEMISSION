import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { DemoNote, MetricCard } from "../../components/common/MetricCard";
import { AgentAvatar } from "../../components/agent/AgentBadges";
import { VerificationStatusBadge } from "../../components/agent/CapabilityBadges";
import { api, type MarketAgent } from "../../services/api/client";

export function BusinessPage() {
  const navigate = useNavigate();
  const [mine, setMine] = useState<MarketAgent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listAgents({ mine: true }).then(setMine, (e: Error) => setError(e.message));
  }, []);

  return (
    <section>
      <DemoNote>Usage metrics are not tracked yet — shown as “—” rather than invented (guide §1.3)</DemoNote>
      <div className="grid g4" style={{ marginTop: 8 }}>
        <MetricCard value={mine ? mine.filter((a) => a.status === "PUBLISHED").length : "—"} label="Published agents" />
        <MetricCard value="—" label="Marketplace discoveries" />
        <MetricCard value="—" label="Completed tasks" />
        <MetricCard value="—" label="Earnings · sandbox" />
      </div>

      <div className="section grid g2">
        <div className="card">
          <div className="row">
            <h3>Your agents</h3>
            <button type="button" className="btn primary" onClick={() => navigate("/agentify")}>
              + Agentify site
            </button>
          </div>
          {error && <div className="callout small" role="alert">{error}</div>}
          <div className="list">
            {mine?.map((a) => (
              <div key={a.id} className="lineitem row">
                <div className="agent">
                  <AgentAvatar initials={a.providerName.slice(0, 2).toUpperCase()} />
                  <div>
                    <h4>{a.name}</h4>
                    <p>
                      {a.capabilities.length} capabilities · {a.oaw
                        ? `peer network ${a.oaw.readiness.peerNetworkLoadable ? "remotely loadable" : "not loadable"} · ${a.oaw.readiness.siteActions} site actions (${a.oaw.readiness.remoteSiteActions} remote)`
                        : `${a.executionReadiness.executable}/${a.executionReadiness.total} executable`} · {a.status.toLowerCase()}
                    </p>
                  </div>
                </div>
                <VerificationStatusBadge status={a.verificationStatus} />
              </div>
            ))}
            {mine && !mine.length && <p className="muted">No agents yet. Agentify a website to publish your first agent to AgentMarket.</p>}
            {!mine && !error && <p className="muted">Loading…</p>}
          </div>
        </div>
        <div className="card">
          <h3>Marketplace funnel</h3>
          <p className="muted">
            The funnel (discovered → matched → authorized → completed) will be populated from audit events once usage is recorded.
          </p>
        </div>
      </div>
    </section>
  );
}
