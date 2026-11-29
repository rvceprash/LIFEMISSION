import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { AgentAvatar, AgentTypeBadge } from "../../components/agent/AgentBadges";
import { ActivityTimeline } from "../activity/ActivityTimeline";
import { CapabilityDiscovery } from "./CapabilityDiscovery";
import { MissionPlanner } from "./MissionPlanner";
import type { MissionTask } from "../../types/mission";
import type { OawRuntimeModules } from "../../oaw/lifemissionOaw";

const ICON: Record<MissionTask["status"], string> = { done: "✓", waiting_approval: "⚠", pending: "◌", denied: "✕" };

/** `runtimeModules` lets tests inject the official OAW runtime; the browser loads it from /runtime/. */
export function MissionPage({ runtimeModules }: { runtimeModules?: OawRuntimeModules } = {}) {
  const [showDemo, setShowDemo] = useState(false);
  const [hasReal, setHasReal] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const entry = (location.state ?? {}) as { goal?: string; autoPlan?: boolean };
  const { mission, agents, activity, openAuthorization } = useDemo();
  const agentById = (id?: string) => agents.find((a) => a.id === id);

  const resolved = mission.tasks.filter((t) => t.status === "done" || t.status === "denied").length;
  const progress = Math.round((resolved / mission.tasks.length) * 100);
  const team = [...new Set(mission.tasks.map((t) => t.agentId).filter(Boolean))].map((id) => agentById(id)!).filter(Boolean);
  const remaining = mission.mandate.totalBudget - mission.committed - mission.serviceFees;
  const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

  return (
    <section>
      {/* One mission entry point: Home "Build my agent team" and top-bar "Start a mission" both land here. */}
      <MissionPlanner key={location.key} initialGoal={entry.goal ?? ""} autoPlan={entry.autoPlan === true} initialMissionId={params.get("missionId")} onMission={(m) => setHasReal(!!m)} runtimeModules={runtimeModules} />

      {/* The demo uses simulated agents and money. It is never shown as, or mixed into, a real mission. */}
      <div className="section">
        <button type="button" className="btn" aria-expanded={showDemo} onClick={() => setShowDemo((v) => !v)}>
          {showDemo ? "Hide demo mission" : "View demo mission (simulated)"}
        </button>
        {!hasReal && !showDemo && <span className="small muted" style={{ marginLeft: 8 }}>A scripted walkthrough with simulated agents and sandbox money.</span>}
      </div>
      {showDemo && (
      <>
      <div className="section">
        <span className="badge gold">DEMO · SIMULATED</span> <span className="eyebrow">Demo mission (in-browser seed data, simulated agents and money)</span>
      </div>
      <div className="grid g3">
        <div className="card" style={{ gridColumn: "span 2" }}>
          <div className="row">
            <div>
              <span className="badge blue">MISSION #{mission.id}</span>
              <h2 style={{ margin: "8px 0 3px" }}>{mission.title}</h2>
              <p className="muted">{mission.rawGoal}</p>
            </div>
            <b>{progress}%</b>
          </div>
          <div className="progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Mission progress">
            <i style={{ width: `${progress}%` }} />
          </div>

          <div className="section">
            <h3>Mission plan</h3>
            <div className="list">
              {mission.tasks.map((t) => {
                const agent = agentById(t.agentId);
                return (
                  <div key={t.id} className={`lineitem row ${t.status === "denied" ? "denied" : ""}`}>
                    <span>
                      <span aria-hidden="true">{ICON[t.status]}</span> {t.label}
                      {t.status === "denied" && <span className="small muted"> — denied by you</span>}
                    </span>
                    {t.status === "waiting_approval" && t.request ? (
                      <button type="button" className="btn warn" onClick={() => openAuthorization(t.id)}>
                        Review ${t.request.amount}
                      </button>
                    ) : agent ? (
                      <span className={`badge ${t.status === "pending" ? "blue" : ""}`}>{agent.name}</span>
                    ) : (
                      <span className="muted small">Pending</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="card">
          <h3>Agent team</h3>
          <div className="list">
            {team.map((a) => (
              <div key={a.id} className="agent">
                <AgentAvatar initials={a.initials} />
                <div>
                  <h4>{a.name} <span className="badge gold">Demo</span></h4>
                  <p>{a.category}</p>
                  <div className="badges">
                    <AgentTypeBadge type={a.type} />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <button type="button" className="btn" style={{ marginTop: 15, width: "100%" }} onClick={() => navigate("/market")}>
            Find another agent
          </button>
        </div>
      </div>

      <div className="section grid g2">
        <div className="card">
          <h3>Agent activity</h3>
          <ActivityTimeline events={activity.slice(-5)} showTime={false} />
        </div>
        <div className="card">
          <h3>Mission economics</h3>
          <div className="row">
            <span>Mission mandate</span>
            <b>{usd(mission.mandate.totalBudget)}</b>
          </div>
          <hr style={{ border: 0, borderTop: "1px solid var(--line)" }} />
          <div className="row">
            <span>Committed</span>
            <b>{usd(mission.committed)}</b>
          </div>
          <div className="row">
            <span>Agent service fees</span>
            <b>{usd(mission.serviceFees)}</b>
          </div>
          <div className="row">
            <span>Remaining authority</span>
            <b>{usd(remaining)}</b>
          </div>
          <div className="callout small" style={{ marginTop: 14 }}>
            Demo uses simulated money. Passport, mandate and approval logic represent the product control plane.
          </div>
        </div>
      </div>

      </>
      )}

      <div className="section">
        <CapabilityDiscovery />
      </div>
    </section>
  );
}
