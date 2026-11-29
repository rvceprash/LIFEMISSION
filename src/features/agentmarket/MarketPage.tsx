import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { AgentCard } from "../../components/agent/AgentCard";
import { RegistryAgentCard } from "../../components/agent/RegistryAgentCard";
import { DemoNote } from "../../components/common/MetricCard";
import { searchAgents } from "../../demo/search";
import { api, type MarketAgent, type MarketSource } from "../../services/api/client";
import { SourcesPanel } from "./SourcesPanel";
import type { Agent } from "../../types/agent";

export function MarketPage() {
  const { agents: demoAgents, mission, openAuthorization, toast, logEvent } = useDemo();
  // ?q= lets other pages (e.g. a mission plan's "Inspect") open AgentMarket on one agent.
  const [params] = useSearchParams();
  const initialQ = (params.get("q") ?? "").slice(0, 200);
  const [query, setQuery] = useState(initialQ);
  const [applied, setApplied] = useState(initialQ);
  const [registry, setRegistry] = useState<MarketAgent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [managing, setManaging] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<MarketSource | null>(null);

  const load = useCallback(async (q: string, sourceId?: string) => {
    setLoading(true);
    setError(null);
    try {
      setRegistry(await api.listAgents(sourceId ? { sourceId } : { q }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the registry.");
      setRegistry(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(initialQ.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  async function onSearch(e: FormEvent) {
    e.preventDefault();
    setApplied(query);
    await load(query.trim());
    logEvent("AgentMarket", `Registry query “${query || "all"}”.`);
  }

  function onHireDemo(agent: Agent) {
    const pending = mission.tasks.find((t) => t.status === "waiting_approval" && t.request?.agentId === agent.id);
    if (pending) openAuthorization(pending.id);
    else toast(`${agent.name} selected · AgentPass verification not run (demo agent)`);
  }

  const demoResults = searchAgents(demoAgents, applied);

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
            placeholder='Search by name or capability, e.g. "travel.flight.search"'
          />
          <button type="submit" className="btn primary" disabled={loading}>
            {loading ? "Searching…" : "Discover agents"}
          </button>
          <button type="button" className="btn" aria-expanded={managing} onClick={() => setManaging((m) => !m)}>
            Manage sources
          </button>
        </form>
        <p className="small muted">
          Humans and agents query the same Firestore registry. Use a capability id (e.g. <code>travel.flight.search</code>) for an exact
          capability match.
          {applied && (
            <>
              {" "}
              <button type="button" className="btn linkbtn" onClick={() => { setQuery(""); setApplied(""); void load(""); }}>
                Clear search
              </button>
            </>
          )}
        </p>
      </div>

      {managing && (
        <SourcesPanel
          onViewAgents={(src) => {
            setSourceFilter(src);
            void load("", src.id);
          }}
          onSynced={() => void load(applied.trim(), sourceFilter?.id)}
        />
      )}

      <div className="section">
        <h3>Registry listings</h3>
        {sourceFilter && (
          <p className="small muted">
            Showing agents from source <b>{sourceFilter.name}</b>.{" "}
            <button type="button" className="btn linkbtn" onClick={() => { setSourceFilter(null); void load(applied.trim()); }}>
              Show all
            </button>
          </p>
        )}
        {error && (
          <div className="callout small" role="alert">
            {error}
          </div>
        )}
        {registry && (
          <div className="grid g3">
            {registry.map((a) => (
              <RegistryAgentCard key={a.id} agent={a} />
            ))}
            {!registry.length && (
              <div className="card muted">
                {applied ? `No registry agents match “${applied}”.` : "No agents published yet. Use Agentify to publish the first one."}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="section">
        <h3>Demo listings</h3>
        <DemoNote>Seed data for the relocation demo · not in the registry · not discoverable by LifeMission</DemoNote>
        <div className="grid g3" style={{ marginTop: 8 }}>
          {demoResults.map((a) => (
            <AgentCard key={a.id} agent={a} onHire={onHireDemo} />
          ))}
          {!demoResults.length && <div className="card muted">No demo listings match.</div>}
        </div>
      </div>
    </section>
  );
}
