import { useState, type FormEvent } from "react";
import { useDemo } from "../../app/providers/DemoProvider";
import { AgentCard } from "../../components/agent/AgentCard";
import { searchAgents } from "../../demo/search";
import type { Agent } from "../../types/agent";

export function MarketPage() {
  const { agents, mission, openAuthorization, toast, logEvent } = useDemo();
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const results = searchAgents(agents, applied);

  function onSearch(e: FormEvent) {
    e.preventDefault();
    setApplied(query);
    const n = searchAgents(agents, query).length;
    logEvent("AgentMarket", `Query “${query || "all"}” returned ${n} demo agent${n === 1 ? "" : "s"}.`);
    toast(`Agent query completed · ${n} match${n === 1 ? "" : "es"}`);
  }

  function onHire(agent: Agent) {
    const pending = mission.tasks.find((t) => t.status === "waiting_approval" && t.request?.agentId === agent.id);
    if (pending) openAuthorization(pending.id);
    else toast(`${agent.name} selected · AgentPass verification not run (demo agent)`);
  }

  return (
    <section>
      <div className="card">
        <form className="marketbar" onSubmit={onSearch} role="search">
          <label htmlFor="market-q" className="visually-hidden">
            Search AgentMarket
          </label>
          <input
            id="market-q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='Ask AgentMarket: "find a mover under $5"'
          />
          <button type="submit" className="btn primary">
            Discover agents
          </button>
        </form>
        <p className="small muted">
          Humans can browse. Agents can query the same marketplace by capability. All listings below are demo seed data
          {applied && (
            <>
              {" "}
              · {results.length} result{results.length === 1 ? "" : "s"} for “{applied}”{" "}
              <button type="button" className="btn" style={{ padding: "2px 10px" }} onClick={() => { setQuery(""); setApplied(""); }}>
                Clear
              </button>
            </>
          )}
          .
        </p>
      </div>
      <div className="section grid g3">
        {results.map((a) => (
          <AgentCard key={a.id} agent={a} onHire={onHire} />
        ))}
        {!results.length && <div className="card muted">No agents match that query.</div>}
      </div>
    </section>
  );
}
