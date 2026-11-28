import { useDemo } from "../../app/providers/DemoProvider";
import { evaluateRequest } from "../../demo/policy";
import { IdentityChecks, PolicyChecks } from "../../components/agentpass/PolicyChecks";
import { AgentTypeBadge, VerificationBadge } from "../../components/agent/AgentBadges";

export function PassPage() {
  const { mission, agents, authorizeTask, denyTask } = useDemo();
  const { mandate } = mission;
  const task = mission.tasks.find((t) => t.status === "waiting_approval" && t.request);
  const req = task?.request;
  const agent = agents.find((a) => a.id === req?.agentId);
  const policy = req ? evaluateRequest(req, mandate, mission.committed) : null;

  return (
    <section>
      <div className="grid g2">
        <div className="card passbox">
          {task && req && agent && policy ? (
            <>
              <div className="badges">
                <span className="badge gold">AGENTPASS · VERIFICATION NOT RUN</span>
                <AgentTypeBadge type={agent.type} />
                <VerificationBadge agent={agent} />
              </div>
              <h2>{agent.name}</h2>
              <p className="muted">{agent.description} — requested delegated authority.</p>
              <h3>Identity &amp; integrity</h3>
              <IdentityChecks isDemo={agent.isDemo} />
              <h3>Requested authority</h3>
              <PolicyChecks checks={policy.checks} />
              <div className="actions" style={{ marginTop: 18 }}>
                <button type="button" className="btn" onClick={() => denyTask(task.id)}>
                  Deny
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={policy.decision === "denied"}
                  onClick={() => authorizeTask(task.id)}
                >
                  Authorize once · ${req.amount}
                </button>
              </div>
            </>
          ) : (
            <>
              <span className="badge">AGENTPASS</span>
              <h2>No pending requests</h2>
              <p className="muted">Every consequential request in this mission has been approved or denied.</p>
            </>
          )}
        </div>

        <div>
          <div className="card">
            <h3>Your mandate</h3>
            <div className="row">
              <span>Total mission budget</span>
              <b>${mandate.totalBudget.toLocaleString("en-US")}</b>
            </div>
            {Object.entries(mandate.categoryLimits).map(([cat, limit]) => (
              <div className="row" key={cat}>
                <span>{cat} transaction limit</span>
                <b>${limit}</b>
              </div>
            ))}
            <div className="row">
              <span>Expires</span>
              <b>{mandate.expiresInDays} days</b>
            </div>
            <button type="button" className="btn" style={{ marginTop: 14 }} disabled title="Mandate editing arrives with the AgentPass backend">
              Edit mandate (coming soon)
            </button>
          </div>
          <div className="card section">
            <h3>Authorization chain</h3>
            <div className="flow">
              <span className="node">LifeMission</span>
              <span>→</span>
              <span className="node">AgentPass</span>
              <span>→</span>
              <span className="node">You</span>
              <span>→</span>
              <span className="node">{agent?.name ?? "Agent"}</span>
            </div>
            <p className="small muted">Finding an agent never automatically grants it permission to spend or access sensitive data.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
