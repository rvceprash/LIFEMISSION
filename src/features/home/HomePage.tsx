import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { DemoNote, MetricCard } from "../../components/common/MetricCard";
import { DEFAULT_GOAL } from "../../demo/seed";

const LOOP = ["Business website", "Agentify", "AgentMarket", "AgentPass", "LifeMission", "Mission accomplished"];

export function HomePage() {
  const navigate = useNavigate();
  const { agents, mission, startMission, toast } = useDemo();
  const [goal, setGoal] = useState(DEFAULT_GOAL);

  // Metrics are derived from actual demo-session state, never invented (guide §1.3).
  const verified = agents.filter((a) => a.verificationStatus === "verified").length;
  const tasksDone = mission.tasks.filter((t) => t.status === "done").length;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    startMission(goal);
    navigate("/mission");
    toast("Mission decomposed · 3 specialist agents discovered (demo)");
  }

  return (
    <section>
      <div className="hero">
        <span className="badge">OPEN AGENTIC WEB</span>
        <h2>One goal in. An open network of agents gets it done.</h2>
        <p className="sub">
          LifeMission is the demand layer. AgentMarket provides discovery. AgentPass provides trust and delegated
          authority. Agentify brings businesses onto the network.
        </p>
        <form className="missionbox" onSubmit={onSubmit}>
          <label htmlFor="goal" className="visually-hidden">
            Describe your mission
          </label>
          <input id="goal" value={goal} onChange={(e) => setGoal(e.target.value)} />
          <button type="submit" className="btn primary" disabled={!goal.trim()}>
            Build my agent team →
          </button>
        </form>
      </div>

      <div className="section">
        <DemoNote>Demo session metrics · derived from in-browser seed data</DemoNote>
        <div className="grid g4" style={{ marginTop: 8 }}>
          <MetricCard value={agents.length} label="Agents in demo registry" />
          <MetricCard value={`${verified}/${agents.length}`} label="Passports verified" />
          <MetricCard value={tasksDone} label="Mission tasks completed" />
          <MetricCard value={`$${mission.committed.toLocaleString("en-US")}`} label="Authorized value · sandbox" />
        </div>
      </div>

      <div className="section">
        <h3>The platform loop</h3>
        <div className="card flow">
          {LOOP.map((n, i) => (
            <span key={n} style={{ display: "contents" }}>
              {i > 0 && <span className="arrow">→</span>}
              <span className="node">{n}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="section grid g2">
        <div className="card">
          <div className="eyebrow">For people</div>
          <h3>Delegate an outcome, not a dozen searches.</h3>
          <p className="muted">
            Describe a life goal. LifeMission decomposes it, discovers specialist agents, requests approvals only when
            needed, and keeps one receipt.
          </p>
          <button type="button" className="btn primary" onClick={() => navigate("/mission")}>
            Explore LifeMission
          </button>
        </div>
        <div className="card">
          <div className="eyebrow">For businesses</div>
          <h3>Turn your website into a hireable agent.</h3>
          <p className="muted">
            Agentify discovers capabilities, generates the agent definition, validates it, creates an AgentPass
            identity, and publishes it to AgentMarket.
          </p>
          <button type="button" className="btn dark" onClick={() => navigate("/agentify")}>
            Agentify a website
          </button>
        </div>
      </div>
    </section>
  );
}
