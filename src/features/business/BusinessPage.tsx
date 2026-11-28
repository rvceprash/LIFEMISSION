import { useNavigate } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { DemoNote, MetricCard } from "../../components/common/MetricCard";
import { AgentAvatar, VerificationBadge } from "../../components/agent/AgentBadges";

export function BusinessPage() {
  const navigate = useNavigate();
  const { agents } = useDemo();
  const mine = agents.filter((a) => a.type === "agentified");

  return (
    <section>
      <DemoNote>Usage metrics are not tracked yet — shown as “—” rather than invented (guide §1.3)</DemoNote>
      <div className="grid g4" style={{ marginTop: 8 }}>
        <MetricCard value={mine.length} label="Published agents (this session)" />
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
          <div className="list">
            {mine.map((a) => (
              <div key={a.id} className="lineitem row">
                <div className="agent">
                  <AgentAvatar initials={a.initials} />
                  <div>
                    <h4>{a.name}</h4>
                    <p>{a.capabilities.length} capabilities</p>
                  </div>
                </div>
                <VerificationBadge agent={a} />
              </div>
            ))}
            {!mine.length && (
              <p className="muted">No agents yet. Agentify a website to publish your first agent to AgentMarket.</p>
            )}
          </div>
        </div>
        <div className="card">
          <h3>Marketplace funnel</h3>
          <p className="muted">
            The funnel (discovered → matched → authorized → completed) will be populated from audit events once the
            backend records them.
          </p>
        </div>
      </div>
    </section>
  );
}
