import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { DemoNote, MetricCard } from "../../components/common/MetricCard";
import { DEFAULT_GOAL } from "../../demo/seed";
import { api } from "../../services/api/client";

const PROTOCOL_NAMES: Record<string, string> = { "open-agentic-web": "Open Agentic Web", a2a: "A2A", mcp: "MCP" };

interface RegistryMetrics {
  agents: number;
  executable: number;
  protocols: string[];
  oawExecutable: number;
}

/** Live AgentMarket metrics, derived from the registry's execution-readiness report (never hard-coded). */
export function registryMetrics(r: { counts: Record<string, number>; groups: Record<string, { protocol: string | null }[]> }): RegistryMetrics {
  const all = Object.values(r.groups).flat();
  return {
    agents: Object.values(r.counts).reduce((a, b) => a + b, 0),
    executable: r.counts.EXECUTABLE_NOW ?? 0,
    protocols: [...new Set(all.map((a) => a.protocol).filter((p): p is string => !!p))].map((p) => PROTOCOL_NAMES[p] ?? p),
    oawExecutable: (r.groups.EXECUTABLE_NOW ?? []).filter((a) => a.protocol === "open-agentic-web").length,
  };
}

const LOOP = ["Business website", "Agentify", "AgentMarket", "AgentPass", "LifeMission", "Mission accomplished"];

export function HomePage() {
  const navigate = useNavigate();
  const { toast } = useDemo();
  const [goal, setGoal] = useState(DEFAULT_GOAL);
  const [metrics, setMetrics] = useState<RegistryMetrics | null>(null);
  const [metricsError, setMetricsError] = useState(false);

  useEffect(() => {
    api.executionReadiness().then((r) => setMetrics(registryMetrics(r)), () => setMetricsError(true));
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    // The real planner (one planning workflow). The demo mission is not touched.
    navigate("/mission", { state: { goal: goal.trim(), autoPlan: true } });
    toast("Planning your mission with live AgentMarket…");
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
        <DemoNote>{metricsError ? "Live AgentMarket metrics unavailable (API not reachable)" : "Live AgentMarket registry"}</DemoNote>
        <div className="grid g4" style={{ marginTop: 8 }} aria-label="AgentMarket metrics">
          <MetricCard value={metrics ? metrics.agents : "—"} label="Agents discovered" />
          <MetricCard value={metrics ? metrics.executable : "—"} label="Executable agents" />
          <MetricCard value={metrics ? metrics.protocols.length : "—"} label={metrics?.protocols.length ? `Protocols represented (${metrics.protocols.join(", ")})` : "Protocols represented"} />
          <MetricCard value={metrics ? metrics.oawExecutable : "—"} label="Executable Open Agentic Web networks" />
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
