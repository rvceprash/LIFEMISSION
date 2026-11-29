import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { api } from "../../services/api/client";
import type { AgentActivityEvent } from "../../../shared/agentify";
import { ActivityTimeline } from "./ActivityTimeline";

type LiveEvent = Omit<AgentActivityEvent, "actorUid">;

/** Backend agentActivity records, grouped by execution (most recent first). */
function RegistryExecutions() {
  const [params] = useSearchParams();
  const missionId = params.get("missionId");
  const executionId = params.get("executionId");
  const [all, setEvents] = useState<LiveEvent[] | null>(null);
  // "View technical trace" from a mission: only that mission's (or execution's) records.
  const events = all && (missionId || executionId) ? all.filter((e) => (missionId ? e.missionId === missionId : true) && (executionId ? e.executionId === executionId : true)) : all;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.listActivity().then(setEvents, (e: unknown) => setError(e instanceof Error ? e.message : "Could not load activity."));
  }, []);
  if (error) return <p className="small muted">{error}</p>;
  if (!events) return <p className="small muted">Loading…</p>;
  const filterNote = (missionId || executionId) && (
    <p className="small muted">
      Showing the technical trace for {missionId ? `mission ${missionId}` : `execution ${executionId}`} · <Link to="/activity">Show all</Link>
    </p>
  );
  if (!events.length) return <>{filterNote}<p className="small muted">No registry agent executions yet.</p></>;
  const groups = new Map<string, LiveEvent[]>();
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) groups.set(e.executionId, [...(groups.get(e.executionId) ?? []), e]);
  return (
    <>
      {filterNote}
      {[...groups.entries()].reverse().slice(0, 10).map(([id, list]) => (
        <div key={id} className="section" aria-label={`Execution ${id}`}>
          <div className="small muted">
            {id.startsWith("plan-")
              ? `Mission planning · mission ${list[0].missionId}`
              : id.startsWith("mission-")
                ? `Mission execution · mission ${list[0].missionId} · results reported by the browser OAW runtime`
              : id.startsWith("oaw-")
                ? `OAW browser runtime · LifeMission → ${list.find((e) => e.agentName)?.agentName ?? "peer"} · executed in your browser (not the server adapter)`
                : `${list[0].agentName} · ${list[0].protocol ?? "—"} · mission ${list[0].missionId}`}
          </div>
          <ActivityTimeline events={list.map((e) => ({ id: e.id, at: new Date(e.at), actor: e.target ? `${e.actor} → ${e.target}` : e.actor, message: e.summary }))} />
        </div>
      ))}
    </>
  );
}

export function ActivityPage() {
  const { activity } = useDemo();
  return (
    <section>
      <div className="card">
        <div className="row">
          <div>
            <h3>Registry agent executions</h3>
            <p className="small muted">Recorded by the backend for every mission plan and execution attempt: interpretation, AgentMarket discovery and ranking, AgentPass decision, protocol request and result.</p>
          </div>
          <span className="badge blue">LIVE RECORDS</span>
        </div>
        <RegistryExecutions />
      </div>
      <div className="card section">
        <div className="row">
          <div>
            <h3>Open Agent Activity</h3>
            <p className="small muted">A transparent trace of discovery, verification, authorization and peer execution.</p>
          </div>
          {/* Not "LIVE TRACE": these events come from the in-browser demo, not backend audit records (guide §16). */}
          <span className="badge gold">DEMO TRACE</span>
        </div>
        <div className="section">
          <ActivityTimeline events={activity} />
        </div>
      </div>
    </section>
  );
}
