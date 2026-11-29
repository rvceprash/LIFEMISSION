import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, type PublicMission } from "../../services/api/client";
import { PLANNING_STAGES, type PlanningStage } from "../../../shared/missions";
import type { OawRuntimeModules } from "../../oaw/lifemissionOaw";
import { RealMission } from "./RealMission";

export { Badges } from "./RealMission";

type StageState = "pending" | "started" | "completed";

/** Planning progress: each line reflects a stage the server reported (never advanced by a timer). */
function PlanningProgress({ stages }: { stages: Record<PlanningStage, StageState> }) {
  return (
    <div className="summary" role="status" aria-label="Planning progress" style={{ marginTop: 12 }}>
      <b>Building your agent team…</b>
      <ul style={{ margin: "6px 0 0", paddingLeft: 4 }}>
        {PLANNING_STAGES.map((s) => (
          <li key={s.id} className="small" style={{ listStyle: "none" }}>
            <span aria-hidden="true">{stages[s.id] === "completed" ? "✓" : stages[s.id] === "started" ? "…" : "○"}</span>{" "}
            <span className={stages[s.id] === "pending" ? "muted" : ""}>{s.label}{stages[s.id] === "started" ? "…" : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const freshStages = () => Object.fromEntries(PLANNING_STAGES.map((s) => [s.id, "pending"])) as Record<PlanningStage, StageState>;

/**
 * The single mission entry point: Home "Build my agent team" and the top bar's "Start a mission" both land
 * here. Planning uses the real planner (POST /api/missions); execution of a planned OAW task runs in this
 * browser through the official OAW runtime, only after the user approves it.
 */
export function MissionPlanner({
  initialGoal = "",
  autoPlan = false,
  initialMissionId = null,
  runtimeModules,
  onMission,
}: {
  initialGoal?: string;
  autoPlan?: boolean;
  initialMissionId?: string | null;
  runtimeModules?: OawRuntimeModules;
  onMission?: (m: PublicMission | null) => void;
}) {
  const [goal, setGoal] = useState(initialGoal);
  const [mission, setMissionState] = useState<PublicMission | null>(null);
  const [busy, setBusy] = useState(false);
  const [stages, setStages] = useState(freshStages);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const setMission = (m: PublicMission | null) => {
    setMissionState(m);
    onMission?.(m);
  };

  async function plan(text: string) {
    setBusy(true);
    setError(null);
    setMission(null);
    setStages(freshStages());
    try {
      const m = await api.planMission(text, (stage, state) => setStages((s) => ({ ...s, [stage]: state })));
      setMission(m);
      const url = new URL(window.location.href);
      url.searchParams.set("missionId", m.id);
      window.history.replaceState(window.history.state, "", url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Planning failed.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (initialMissionId) api.getMission(initialMissionId).then(setMission, () => setError("That mission could not be loaded."));
    else if (autoPlan && initialGoal.trim()) void plan(initialGoal.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (goal.trim() && !busy) void plan(goal.trim());
  };

  return (
    <>
      <div className="card">
        <div className="row">
          <div>
            <h3>What do you want to accomplish?</h3>
            <p className="small muted">LifeMission interprets your goal, finds capable agents in AgentMarket, checks trust and permissions, and builds your agent team. Nothing runs until you approve it.</p>
          </div>
          <span className="badge blue">LIVE AGENTMARKET</span>
        </div>
        <form className="missionbox" onSubmit={onSubmit} style={{ marginTop: 10 }}>
          <label htmlFor="mission-request" className="visually-hidden">
            Mission request
          </label>
          <input id="mission-request" value={goal} maxLength={1000} placeholder="Describe your mission" onChange={(e) => setGoal(e.target.value)} />
          <button type="submit" className="btn primary" disabled={!goal.trim() || busy}>
            {busy ? "Planning…" : "Plan mission"}
          </button>
        </form>
        {busy && <PlanningProgress stages={stages} />}
        {error && (
          <p className="small" role="alert">
            {error}
          </p>
        )}
      </div>
      {mission && <RealMission mission={mission} onMission={setMission} runtimeModules={runtimeModules} />}
    </>
  );
}
