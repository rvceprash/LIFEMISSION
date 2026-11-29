import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PublicMission } from "../../services/api/client";
import { ActivityTimeline } from "../activity/ActivityTimeline";
import { ConsentCard, type PendingConsent } from "../../components/oaw/ConsentCard";
import type { AgentActivityEvent } from "../../../shared/agentify";
import {
  buildInvocationRequest,
  buildReceipt,
  computeMissionStatus,
  executionChannel,
  hopReason,
  isRunnableTask,
  missionEconomics,
  missionResults,
  oawTaskStatus,
  resultLimitations,
  summarizeHops,
  type MissionPeerHop,
  type MissionStatus,
  type MissionTaskResult,
  type PlannedAgentBadge,
  type PlannedCandidate,
  type PlannedTask,
} from "../../../shared/missions";
import { getSessionOawModel, setSessionOawModel } from "../../oaw/sessionModel";
import { ApiError } from "../../services/api/client";
import { LifeMissionOaw, type ObservedPeerCall, type OawActivity, type OawConsentDecision, type OawModelConfig, type OawRuntimeModules } from "../../oaw/lifemissionOaw";

// ---------- labels ----------

const BADGE: Record<PlannedAgentBadge, { label: string; cls: string }> = {
  a2a: { label: "A2A", cls: "blue" },
  "open-agentic-web": { label: "Open Agentic Web", cls: "blue" },
  nanda: { label: "NANDA", cls: "" },
  "lifemission-native": { label: "LifeMission native", cls: "" },
  verified: { label: "Verified", cls: "" },
  "partially-verified": { label: "Partially verified", cls: "gold" },
  executable: { label: "Executable", cls: "" },
  "approval-required": { label: "Approval required", cls: "gold" },
};
const PROTOCOL: Record<string, string> = { a2a: "A2A", "open-agentic-web": "Open Agentic Web", mcp: "MCP", nanda: "NANDA" };
const SOURCE: Record<string, string> = { nanda: "NANDA Index", "open-agentic-web": "Open Agentic Web", a2a: "A2A", mcp: "MCP", "lifemission-native": "LifeMission" };
const PASS: Record<string, { label: string; cls: string }> = {
  allowed: { label: "Permitted automatically", cls: "" },
  approval_required: { label: "Requires your approval", cls: "gold" },
  denied: { label: "Blocked", cls: "red" },
};
const CREDENTIAL: Record<string, string> = { REQUIRED: "needs its own API credential", OPTIONAL: "optional", NONE: "none", UNKNOWN: "unknown" };
const VERIFICATION: Record<string, string> = { VERIFIED: "Verified", PARTIALLY_VERIFIED: "Partially verified", UNVERIFIED: "Unverified", FAILED: "Verification failed" };
const TASK_STATUS: Record<PlannedTask["status"], { label: string; cls: string }> = {
  assigned: { label: "Agent assigned", cls: "" },
  approval_required: { label: "Awaiting approval", cls: "gold" },
  blocked: { label: "Blocked by AgentPass", cls: "red" },
  unassigned: { label: "No executable agent found", cls: "red" },
};
const RESULT_STATUS: Record<MissionTaskResult["status"], { label: string; cls: string }> = {
  completed: { label: "Completed", cls: "" },
  completed_with_limitations: { label: "Completed with limitations", cls: "gold" },
  action_required: { label: "Needs more information", cls: "gold" },
  failed: { label: "Not completed", cls: "red" },
};
export const MISSION_STATUS: Record<MissionStatus, { label: string; cls: string }> = {
  PLANNING: { label: "Planning", cls: "blue" },
  PLAN_READY: { label: "Plan ready", cls: "" },
  AWAITING_APPROVAL: { label: "Awaiting your approval", cls: "gold" },
  RUNNING: { label: "Running", cls: "blue" },
  COMPLETED: { label: "Completed", cls: "" },
  COMPLETED_WITH_LIMITATIONS: { label: "Completed with limitations", cls: "gold" },
  FAILED: { label: "Failed", cls: "red" },
};

export function Badges({ badges }: { badges: PlannedAgentBadge[] }) {
  return (
    <span className="badges" style={{ margin: 0 }}>
      {badges.map((b) => (
        <span key={b} className={`badge ${BADGE[b].cls}`}>
          {BADGE[b].label}
        </span>
      ))}
    </span>
  );
}

function sourceLabel(c: PlannedCandidate) {
  const s = c.sources.filter((x) => x !== "a2a" || c.sources.length === 1);
  return s.map((x) => SOURCE[x] ?? x).join(" · ") || "—";
}

export function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** Some runtimes return CRUSE JSON ({"cruse":1,"text":...}); show its text. Otherwise the text as is. */
export function normalizeAnswer(text: string | null): string | null {
  if (!text) return text;
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && typeof v.text === "string") return v.text;
  } catch {
    /* plain text */
  }
  return text;
}

const toHop = (p: ObservedPeerCall): MissionPeerHop => ({ caller: p.caller, peer: p.peer, url: p.url, host: p.host, depth: p.depth, status: p.status, detail: p.detail, answerExcerpt: p.answerPreview });

/** What LifeMission sends the selected agent (same for every protocol): see shared `buildInvocationRequest`. */
export const requestFor = (mission: Pick<PublicMission, "goal" | "constraints" | "budget">, task: PlannedTask) => buildInvocationRequest(mission, task);

// ---------- consumer activity (derived from persisted events only) ----------

type LiveEvent = Omit<AgentActivityEvent, "actorUid">;

export function friendlyActivity(events: LiveEvent[], selectedNames: Set<string>) {
  const contacted = new Set(events.filter((e) => e.eventType === "oaw.peer.network.loaded").map((e) => e.target ?? e.agentName));
  const out: { id: string; at: Date; actor: string; message: string }[] = [];
  for (const e of events) {
    const t = e.target ?? e.agentName;
    let msg: string | null = null;
    switch (e.eventType) {
      case "mission.created":
        msg = "Mission created";
        break;
      case "mission.planning.completed":
        msg = "Goal interpreted";
        break;
      case "agentmarket.discovery.completed":
        msg = "AgentMarket searched";
        break;
      case "agent.selected":
        msg = `${e.agentName} selected`;
        break;
      case "agentpass.evaluated":
        msg = e.authorizationDecision === "allowed" ? `${t} permitted automatically` : e.authorizationDecision === "denied" ? `${t} blocked` : `Approval required for ${t}`;
        break;
      case "mission.plan.ready":
        msg = "Mission plan ready";
        break;
      case "agentpass.approval.granted":
        msg = `You approved ${t}`;
        break;
      case "oaw.peer.network.loaded":
        msg = `${t} contacted`;
        break;
      case "oaw.peer.observed":
        if (e.status === "ran") msg = `${t} consulted`;
        else if (e.status === "failed") msg = `${t} could not be reached`;
        break;
      case "oaw.peer.skipped":
        if (!contacted.has(t) && !selectedNames.has(t)) msg = `${t} skipped — ${/limit|deadline/i.test(e.summary) ? "runtime interaction limit" : "skipped by the runtime"}`;
        break;
      case "oaw.consent.declined":
        if (!contacted.has(t) && !selectedNames.has(t)) msg = `You declined contacting ${t}`;
        break;
      case "oaw.execution.completed":
        msg = "Mission result received";
        break;
      case "oaw.execution.failed":
        msg = "Execution stopped before a result";
        break;
      case "mission.task.agent.changed":
        msg = `You switched a task to ${t}`;
        break;
      case "mission.receipt.created":
        msg = "Mission receipt created";
        break;
    }
    if (msg) out.push({ id: e.id, at: new Date(e.at), actor: e.actor, message: msg });
  }
  return out;
}

// ---------- model step (OAW runtime model; separate from the server planner) ----------

function ModelStep({ onChoose, onCancel }: { onChoose: (m: OawModelConfig) => void; onCancel: () => void }) {
  const [mode, setMode] = useState<OawModelConfig["mode"]>("byok");
  const [f, setF] = useState({ apiKey: "", router: "", model: "" });
  return (
    <div className="summary" aria-label="Choose AI model" style={{ marginTop: 10 }}>
      <b>Choose the AI model the agent networks use</b>
      <p className="small muted" style={{ margin: "4px 0 8px" }}>
        The partner networks run in your browser on a model you choose. Your key stays in this page's memory, goes only to your provider, and is never saved. LifeMission's own planning model is not used here.
      </p>
      <div className="form small">
        <label style={{ fontWeight: 400 }}>
          <input type="radio" name="lm-model" checked={mode === "byok"} onChange={() => setMode("byok")} style={{ width: "auto" }} /> Use my AI provider key
        </label>
        {mode === "byok" && (
          <>
            <label htmlFor="lm-key">Provider API key</label>
            <input id="lm-key" type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} />
            <label htmlFor="lm-router">Provider URL (optional; default Otari)</label>
            <input id="lm-router" value={f.router} placeholder="https://api.otari.ai/api/v1" onChange={(e) => setF({ ...f, router: e.target.value })} />
            <label htmlFor="lm-model">Model (optional)</label>
            <input id="lm-model" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />
          </>
        )}
        <label style={{ fontWeight: 400 }}>
          <input type="radio" name="lm-model" checked={mode === "runtime-mock"} onChange={() => setMode("runtime-mock")} style={{ width: "auto" }} /> Use the test model (no AI — for demonstrations)
        </label>
      </div>
      <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={mode === "byok" && !f.apiKey.trim()}
          onClick={() => onChoose(mode === "byok" ? { mode: "byok", apiKey: f.apiKey.trim(), router: f.router.trim() || undefined, model: f.model.trim() || undefined } : { mode: "runtime-mock" })}
        >
          Continue
        </button>
      </div>
    </div>
  );
}

// ---------- execution progress ----------

function Step({ mark, children }: { mark: "done" | "active" | "deferred" | "failed"; children: React.ReactNode }) {
  const icon = { done: "✓", active: "…", deferred: "○", failed: "✕" }[mark];
  return (
    <li className="small" style={{ listStyle: "none" }}>
      <span aria-hidden="true">{icon}</span> {children}
    </li>
  );
}

function hopStep(h: MissionPeerHop, verb: "connected" | "consulted") {
  const name = h.peer;
  if (h.status === "ran" || (verb === "connected" && h.status === "loaded")) return <Step key={h.url + h.peer} mark="done">{name} {verb}</Step>;
  if (h.status === "loading" || h.status === "loaded") return <Step key={h.url + h.peer} mark="active">{verb === "connected" ? `Connecting to ${name}` : `Consulting ${name}`}</Step>;
  if (h.status === "skipped") return <Step key={h.url + h.peer} mark="deferred">{name} deferred — {hopReason(h)}</Step>;
  if (h.status === "declined") return <Step key={h.url + h.peer} mark="deferred">{name} not contacted — you declined</Step>;
  return <Step key={h.url + h.peer} mark="failed">{name} could not be reached</Step>;
}

function ExecutionProgress({ task, hops, approved, running, result }: { task: PlannedTask; hops: MissionPeerHop[]; approved: boolean; running: boolean; result: MissionTaskResult | null }) {
  const sel = task.selected!;
  const channel = executionChannel(task);
  const { first, nested } = channel === "browser-oaw" ? summarizeHops(hops, sel.networkUrl!, sel.agentName) : { first: null, nested: [] };
  const a2aReached = result?.executionEvidence.kind === "a2a" && result.executionEvidence.httpStatus !== null;
  return (
    <div aria-label={`Coordinating task ${task.id}`} style={{ marginTop: 8 }}>
      <ul style={{ margin: 0, paddingLeft: 4 }}>
        <Step mark="done">LifeMission understood your goal</Step>
        {approved && <Step mark="done">You approved {sel.agentName}</Step>}
        {channel === "browser-oaw" && (first ? hopStep(first, "connected") : running ? <Step mark="active">Waiting for your consent to contact {sel.agentName}</Step> : null)}
        {channel === "browser-oaw" && nested.map((h) => hopStep(h, "consulted"))}
        {channel === "server-a2a" && running && <Step mark="active">Contacting {sel.agentName}</Step>}
        {channel === "server-a2a" && a2aReached && <Step mark="done">{sel.agentName} contacted</Step>}
        {result && (result.status === "completed" || result.status === "completed_with_limitations") && <Step mark="done">Result received</Step>}
        {result?.status === "action_required" && <Step mark="deferred">{sel.agentName} needs more information — LifeMission stopped here; nothing was booked or paid</Step>}
        {result?.status === "failed" && <Step mark="failed">Stopped: {result.error?.message}</Step>}
      </ul>
      <p className="small muted" style={{ margin: "4px 0 0" }}>
        {channel === "browser-oaw" ? "Only steps the agent runtime actually performed in your browser are shown." : "Only steps LifeMission's server actually performed are shown."}
      </p>
    </div>
  );
}

// ---------- the real mission ----------

interface RunState {
  taskId: string;
  hops: MissionPeerHop[];
}

export function RealMission({ mission, onMission, runtimeModules }: { mission: PublicMission; onMission: (m: PublicMission) => void; runtimeModules?: OawRuntimeModules }) {
  // Session memory only (sessionModel.ts): reused for later OAW tasks; never stored or sent to the server.
  const [model, setModelState] = useState<OawModelConfig | null>(getSessionOawModel);
  const setModel = (m: OawModelConfig | null) => {
    setSessionOawModel(m);
    setModelState(m);
  };
  const [modelFor, setModelFor] = useState<string | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  const [consent, setConsent] = useState<PendingConsent | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [events, setEvents] = useState<LiveEvent[] | null>(null);
  const results = missionResults(mission);
  const resultOf = (id: string) => results.find((r) => r.taskId === id) ?? null;
  const status: MissionStatus = run ? "RUNNING" : mission.status;

  const loadActivity = useCallback(() => {
    api.missionActivity(mission.id).then(setEvents, () => setEvents([]));
  }, [mission.id]);
  useEffect(loadActivity, [loadActivity]);

  async function execute(task: PlannedTask, m: OawModelConfig) {
    const sel = task.selected!;
    setNotice(null);
    setRun({ taskId: task.id, hops: [] });
    const startedAt = new Date().toISOString();
    const executionId = `oaw-${crypto.randomUUID()}`;
    const collected: OawActivity[] = [];
    const consentCount = { allowed: 0, declined: 0 };
    let resultBody: Record<string, unknown> | null = null;
    try {
      // AgentPass is re-evaluated by the server at approval time (authoritative; the plan may be stale).
      const ev = await api.evaluate(sel.agentId, sel.capabilityId).catch(() => null);
      const oaw = await LifeMissionOaw.init({
        modules: runtimeModules,
        model: m,
        onConsent: (prompt) =>
          new Promise<OawConsentDecision>((resolve) =>
            setConsent({
              prompt,
              resolve: (d) => {
                setConsent(null);
                consentCount[d === "decline" ? "declined" : "allowed"]++;
                resolve(d);
              },
            }),
          ),
        onEvent: (e) => collected.push(e),
        onPeers: (peers) => setRun({ taskId: task.id, hops: peers.map(toHop) }),
      });
      const r = await oaw.invokeOawPeer(sel.networkUrl!, buildInvocationRequest(mission, task), {
        agentId: sel.agentId,
        agentName: sel.agentName,
        capabilityId: sel.capabilityId,
        missionId: mission.id,
        agentPass: ev ? { decision: ev.decision, reasons: ev.reasons } : null,
        approvedByUser: true,
      });
      resultBody = {
        taskId: task.id,
        agentId: sel.agentId,
        executionId,
        ok: r.ok,
        approvedByUser: true,
        consent: consentCount,
        modelMode: r.modelMode,
        modelCalls: r.modelCalls,
        hops: r.peers.map(toHop),
        requestedInput: r.requestedInput,
        resultText: r.text,
        error: r.error,
        startedAt,
        completedAt: new Date().toISOString(),
        latencyMs: r.latencyMs,
      };
    } catch (e) {
      resultBody = { taskId: task.id, agentId: sel.agentId, executionId, ok: false, approvedByUser: true, consent: consentCount, modelMode: m.mode, modelCalls: 0, hops: [], resultText: null, error: { category: "peer_runtime_error", message: e instanceof Error ? e.message : String(e) }, startedAt, completedAt: new Date().toISOString(), latencyMs: 0 };
    } finally {
      setConsent(null);
    }
    if (collected.length) await api.recordOawActivity({ executionId, missionId: mission.id, events: collected.slice(0, 80) }).catch(() => setNotice("The activity trace could not be saved."));
    try {
      onMission(await api.recordMissionResult(mission.id, resultBody!));
    } catch {
      // Keep the real result on screen even if it could not be saved.
      const b = resultBody!;
      const hops = b.hops as MissionPeerHop[];
      const base = {
        status: oawTaskStatus(b.ok === true, hops, sel.networkUrl!, sel.agentName, b.requestedInput === true),
        agentName: sel.agentName,
        error: (b.error as MissionTaskResult["error"]) ?? null,
        executionEvidence: { kind: "oaw" as const, runtime: "official-oaw-browser-runtime" as const, networkUrl: sel.networkUrl!, modelMode: m.mode, modelCalls: Number(b.modelCalls) || 0, consent: consentCount, hops, requestedInput: b.requestedInput === true },
      };
      const local: MissionTaskResult = {
        missionId: mission.id, taskId: task.id, agentId: sel.agentId, protocol: "open-agentic-web", ...base, result: (b.resultText as string | null) ?? null,
        approvedByUser: true, agentPassDecision: sel.agentPass.decision, executionId, startedAt, completedAt: String(b.completedAt), durationMs: Number(b.latencyMs) || 0,
        limitations: resultLimitations(base), pricing: sel.pricing,
      };
      const next = { ...mission, results: [...results.filter((x) => x.taskId !== task.id), local], executionStarted: true };
      const st = computeMissionStatus(next);
      onMission({ ...next, status: st, receipt: ["COMPLETED", "COMPLETED_WITH_LIMITATIONS", "FAILED"].includes(st) ? buildReceipt({ ...next, status: st, ownerUid: "" }, new Date().toISOString()) : null });
      setNotice("The result is shown but could not be saved to your account.");
    }
    setRun(null);
    loadActivity();
  }

  /** Server channel: the existing A2A adapter, behind AgentPass and your approval. No OAW model is involved. */
  async function executeServer(task: PlannedTask) {
    setNotice(null);
    setRun({ taskId: task.id, hops: [] });
    try {
      onMission(await api.executeMissionTask(mission.id, task.id, true));
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : "The task could not be run.");
    }
    setRun(null);
    loadActivity();
  }

  /** Mission execution router (client side): the selected agent's protocol decides HOW the task runs. */
  function approveAndRun(task: PlannedTask) {
    if (run) return;
    const channel = executionChannel(task);
    if (channel === "server-a2a") return void executeServer(task);
    if (channel !== "browser-oaw") return;
    if (!model) return setModelFor(task.id);
    void execute(task, model);
  }

  const resolved = mission.tasks.filter((t) => !isRunnableTask(t) || resultOf(t.id)).length;
  const anyRun = results.length > 0 || !!run;
  const progress = anyRun ? Math.round((resolved / Math.max(1, mission.tasks.length)) * 100) : 0;
  const econ = missionEconomics(mission);
  const currency = econ.budget?.currency ?? "USD";
  const selectedNames = new Set(mission.tasks.flatMap((t) => (t.selected ? [t.selected.agentName] : [])));
  const receipt = mission.receipt ?? null;

  return (
    <div aria-label="Mission plan preview">
      <div className="grid g3" style={{ marginTop: 14 }}>
        <div className="card" style={{ gridColumn: "span 2" }}>
          <div className="row">
            <div>
              <span className="badge blue">MISSION</span> <span className={`badge ${MISSION_STATUS[status].cls}`}>{MISSION_STATUS[status].label}</span>
              <h2 style={{ margin: "8px 0 3px" }}>{mission.goal}</h2>
              <p className="muted" style={{ margin: 0 }}>{mission.originalRequest}</p>
              {mission.summary && <p className="small muted">{mission.summary}</p>}
            </div>
            <b>{progress}%</b>
          </div>
          <div className="progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Mission progress">
            <i style={{ width: `${progress}%` }} />
          </div>
          {!anyRun && <div className="callout small" style={{ marginTop: 12 }}>Plan only. No agent has been contacted yet. Approve a task to run it; each website it contacts will also ask for your consent.</div>}
          {notice && <p className="small" role="alert">{notice}</p>}
          {(mission.planner?.warnings?.length ?? 0) > 0 && (
            <details className="small muted" style={{ marginTop: 6 }}>
              <summary>Planner notes ({mission.planner!.warnings!.length})</summary>
              <ul style={{ margin: "4px 0 0" }}>
                {mission.planner!.warnings!.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </details>
          )}

          <div className="section">
            <h3>Mission plan</h3>
            {mission.tasks.map((t, i) => (
              <TaskCard
                key={t.id}
                task={t}
                index={i}
                result={resultOf(t.id)}
                busy={!!run}
                running={run?.taskId === t.id}
                liveHops={run?.taskId === t.id ? run.hops : null}
                onRun={() => approveAndRun(t)}
                onSelectAgent={async (agentId) => {
                  try {
                    onMission(await api.selectTaskAgent(mission.id, t.id, agentId));
                    setNotice(null);
                    loadActivity();
                  } catch (e) {
                    setNotice(e instanceof ApiError ? e.message : "That agent could not be selected.");
                  }
                }}
              >
                {modelFor === t.id && (
                  <ModelStep
                    onCancel={() => setModelFor(null)}
                    onChoose={(m) => {
                      setModel(m);
                      setModelFor(null);
                      void execute(t, m);
                    }}
                  />
                )}
              </TaskCard>
            ))}
            {model && (
              <p className="small muted">
                Agent networks run on: {model.mode === "byok" ? "your AI provider key (memory only)" : "the test model (no AI)"} ·{" "}
                <button type="button" className="btn" style={{ padding: "2px 8px" }} onClick={() => setModel(null)} disabled={!!run}>
                  change
                </button>
              </p>
            )}
          </div>

          {results.some((r) => r.status !== "failed") && (
            <div className="section" aria-label="Mission results">
              <h3>Mission results</h3>
              {results.filter((r) => r.status !== "failed").map((r) => {
                const ev = r.executionEvidence;
                const excerpts = ev.kind === "oaw" ? summarizeHops(ev.hops, ev.networkUrl, r.agentName).nested.filter((h) => h.status === "ran" && h.answerExcerpt) : [];
                const task = mission.tasks.find((t) => t.id === r.taskId);
                return (
                  <div key={r.taskId} className="summary small" style={{ marginTop: 8 }} aria-label={`Result for ${r.taskId}`}>
                    <b>
                      {task?.intent ?? r.taskId} — answer from {r.agentName}
                    </b>{" "}
                    <span className="badge blue">{PROTOCOL[r.protocol]}</span>
                    {ev.kind === "oaw" && ev.modelMode === "runtime-mock" && <p className="muted" style={{ margin: "2px 0" }}>Test model (no AI): this text is the runtime's concatenation of tool results, not an AI answer.</p>}
                    {r.status === "action_required" && <p className="muted" style={{ margin: "2px 0" }}>The agent asked for more information or a consequential step. LifeMission stopped here: nothing was booked, held or paid.</p>}
                    <div style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{normalizeAnswer(r.result)}</div>
                    {excerpts.length > 0 && (
                      <details style={{ marginTop: 8 }}>
                        <summary>What each network replied (excerpts recorded by the runtime)</summary>
                        <ul>
                          {excerpts.map((h) => (
                            <li key={h.url}>
                              <b>{h.peer}:</b> {normalizeAnswer(h.answerExcerpt)}
                              {h.answerExcerpt!.length >= 300 ? "…" : ""}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {receipt && <MissionReceiptView receipt={receipt} missionId={mission.id} />}
        </div>

        <div className="card">
          <h3>Agent team</h3>
          {mission.selectedAgents.length === 0 ? (
            <p className="small muted">No executable agents were selected for this mission.</p>
          ) : (
            <div className="list">
              {mission.selectedAgents.map((m) => {
                const t = mission.tasks.find((x) => x.selected?.agentId === m.agentId);
                const c = t?.selected;
                return (
                  <div key={m.agentId} className="lineitem" aria-label={`Team member ${m.agentName}`}>
                    <b>{m.agentName}</b>
                    <div className="small muted">{mission.tasks.filter((x) => m.taskIds.includes(x.id)).map((x) => x.intent).join(" · ")}</div>
                    <Badges badges={m.badges} />
                    {c && (
                      <div className="small" style={{ marginTop: 4 }}>
                        {PROTOCOL[c.protocol ?? ""] ?? "—"} · {sourceLabel(c)} · {c.executionState === "EXECUTABLE_NOW" ? "Executable now" : c.executionState} · {VERIFICATION[c.verificationStatus] ?? c.verificationStatus} · AgentPass: {PASS[c.agentPass.decision].label}
                      </div>
                    )}
                    <Link className="small" to={`/market?q=${encodeURIComponent(m.agentName)}`}>
                      Inspect
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="section grid g2">
        <div className="card">
          <h3>Agent activity</h3>
          {events === null ? <p className="small muted">Loading…</p> : <ActivityTimeline events={friendlyActivity(events, selectedNames).slice(-12)} showTime={false} />}
          <Link className="small" to={`/activity?missionId=${encodeURIComponent(mission.id)}`}>
            View technical trace
          </Link>
        </div>
        <div className="card" aria-label="Mission economics">
          <h3>Mission economics</h3>
          <div className="eyebrow">Mission budget</div>
          <div className="row">
            <span>Budget limit</span>
            <b>{econ.budget ? formatMoney(econ.budget.amount, econ.budget.currency) : "No budget stated"}</b>
          </div>
          <hr style={{ border: 0, borderTop: "1px solid var(--line)" }} />
          <div className="row">
            <span>Authorized</span>
            <b>{formatMoney(econ.authorized, currency)}</b>
          </div>
          <div className="row">
            <span>Known committed cost</span>
            <b>{formatMoney(econ.knownCommittedCost, currency)}</b>
          </div>
          <div className="row">
            <span>Remaining authority</span>
            <b>{econ.remainingAuthority !== null ? formatMoney(econ.remainingAuthority, currency) : econ.budget ? "Not calculated — provider pricing unknown" : "—"}</b>
          </div>
          {econ.rows.length > 0 && (
            <div className="small" style={{ marginTop: 8 }}>
              <b>Provider pricing</b>
              <ul style={{ margin: "4px 0 0" }}>
                {econ.rows.map((r) => (
                  <li key={r.agentName}>
                    {r.agentName}
                    {r.via ? <span className="muted"> (via {r.via})</span> : null}: {r.label}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="row" style={{ marginTop: 8 }}>
            <span>Budget status</span>
            <b>{econ.budgetStatus === "cannot_evaluate" ? "Cannot fully evaluate yet" : econ.budgetStatus === "within_known_costs" ? "Within budget for published prices" : "No budget stated"}</b>
          </div>
          <div className="callout small" style={{ marginTop: 14 }}>
            LifeMission makes no payments yet. Prices come only from what providers publish in AgentMarket; nothing is estimated.
          </div>
        </div>
      </div>
      {consent && <ConsentCard pending={consent} />}
    </div>
  );
}

function TaskCard({
  task,
  index,
  result,
  busy,
  running,
  liveHops,
  onRun,
  onSelectAgent,
  children,
}: {
  task: PlannedTask;
  index: number;
  result: MissionTaskResult | null;
  busy: boolean;
  running: boolean;
  liveHops: MissionPeerHop[] | null;
  onRun: () => void;
  onSelectAgent: (agentId: string) => Promise<void>;
  children?: React.ReactNode;
}) {
  const [choosing, setChoosing] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const sel = task.selected;
  const st = running ? { label: "Running", cls: "blue" } : result ? RESULT_STATUS[result.status] : TASK_STATUS[task.status];
  const runnable = isRunnableTask(task);
  const channel = executionChannel(task);
  const credentialGate = result?.executionEvidence.kind === "a2a" && result.executionEvidence.credentialGate === true;
  const stuck = result?.status === "action_required" || result?.status === "failed";
  return (
    <div className="card" aria-label={`Task ${index + 1}`} style={{ marginTop: 10 }}>
      <div className="row">
        <h4 style={{ margin: 0 }}>
          {index + 1}. {task.intent}
        </h4>
        <span className={`badge ${st.cls}`}>{st.label}</span>
      </div>
      <p className="small muted" style={{ margin: "4px 0 8px" }}>{task.description}</p>
      {sel ? (
        <div className="summary small">
          <div className="row">
            <b>{sel.agentName}</b>
            <span className="badges" style={{ margin: 0 }}>
              <span className="badge blue">{PROTOCOL[sel.protocol ?? ""] ?? "—"}</span>
              <span className="badge">{sel.executionState === "EXECUTABLE_NOW" ? "Executable" : sel.executionState}</span>
              {sel.verificationStatus !== "VERIFIED" && <span className="badge gold">{VERIFICATION[sel.verificationStatus]}</span>}
              {(sel.missionUsability === "REQUIRES_CREDENTIAL" || credentialGate) && <span className="badge red">Needs API credential</span>}
            </span>
          </div>
          <p style={{ margin: "6px 0 0" }}>
            <b>Why selected:</b> {sel.reason}
          </p>
          <div className="row" style={{ marginTop: 6 }}>
            <span>AgentPass</span>
            <span className={`badge ${PASS[sel.agentPass.decision].cls}`}>{PASS[sel.agentPass.decision].label}</span>
          </div>
          <div className="row">
            <span>Pricing</span>
            <b>{sel.pricing}</b>
          </div>
          <details style={{ marginTop: 6 }}>
            <summary>How this agent was chosen</summary>
            <p className="muted" style={{ margin: "4px 0" }}>
              Source: {sourceLabel(sel)} · capability: {sel.capabilityName} · fit {Math.round(sel.score * 100)}%{sel.agentPass.reasons[0] ? ` · ${sel.agentPass.reasons[0]}` : ""}
            </p>
            {task.alternatives.length > 0 && (
              <>
                <b>Alternatives:</b>
                <ul style={{ margin: "4px 0 0" }}>
                  {task.alternatives.map((a) => (
                    <li key={a.agentId}>
                      {a.agentName} <span className="muted">· {PROTOCOL[a.protocol ?? ""] ?? "—"} · fit {Math.round(a.score * 100)}% · {a.reason}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="muted" style={{ margin: "4px 0 0" }}>
              AgentMarket: {task.discovery.matched} matching agents, {task.discovery.candidatePool} executable candidates ranked
              {task.discovery.excluded.length > 0 && ` · excluded: ${task.discovery.excluded.map((e) => `${e.count} ${e.reason.toLowerCase()}`).join("; ")}`}
            </p>
          </details>
          {task.note && <p className="muted" style={{ margin: "4px 0 0" }}>{task.note}</p>}
        </div>
      ) : (
        <p className="small">
          <b>No executable agent found</b>
          {task.note ? ` — ${task.note}` : ""}
        </p>
      )}

      {runnable && (!result || result.status === "failed") && !running && (
        <div style={{ marginTop: 8 }}>
          <button type="button" className="btn primary" disabled={busy} onClick={onRun}>
            {result ? "Try again" : sel!.agentPass.decision === "approval_required" ? "Approve & Run" : "Run"}
          </button>
          <span className="small muted" style={{ marginLeft: 8 }}>
            {sel!.agentPass.decision === "approval_required" ? `AgentPass: approving lets LifeMission ask ${sel!.agentName} to do this task. ` : ""}
            It does not approve bookings, payments or other commitments; LifeMission asks the agent to prepare only.
            {channel === "browser-oaw" ? " Each website it contacts will also ask for your consent." : ""}
          </span>
        </div>
      )}
      {sel && !runnable && sel.agentPass.decision !== "denied" && <p className="small muted">Running {PROTOCOL[sel.protocol ?? ""] ?? "this kind of"} agent from a mission is not supported yet.</p>}
      {sel?.credentialEvidence && sel.missionUsability === "REQUIRES_CREDENTIAL" && !result && <p className="small muted">{sel.credentialEvidence} LifeMission holds no credential for it.</p>}
      {stuck && !running && (
        <div className="row" style={{ justifyContent: "flex-start", gap: 8, marginTop: 8 }}>
          {credentialGate && (
            <button type="button" className="btn" disabled title="LifeMission cannot store agent credentials yet (no credential vault).">
              Provide credential
            </button>
          )}
          {task.alternatives.length > 0 && (
            <button type="button" className="btn" disabled={busy} aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>
              Try another agent
            </button>
          )}
          {credentialGate && <span className="small muted">{sel?.agentName} needs its own API credential, which LifeMission does not hold.</span>}
        </div>
      )}
      {choosing && (
        <div className="summary small" aria-label={`Other agents for task ${index + 1}`} style={{ marginTop: 8 }}>
          <b>Other agents AgentMarket ranked for this task</b>
          <ul style={{ margin: "6px 0 0", paddingLeft: 16 }}>
            {task.alternatives.map((a) => (
              <li key={a.agentId} style={{ marginBottom: 6 }}>
                <b>{a.agentName}</b> · {PROTOCOL[a.protocol ?? ""] ?? "—"} · {a.executionState === "EXECUTABLE_NOW" ? "Executable" : a.executionState} · {VERIFICATION[a.verificationStatus] ?? a.verificationStatus} · Credential:{" "}
                {CREDENTIAL[a.credentialRequirement ?? "UNKNOWN"]} · AgentPass: {PASS[a.agentPass.decision].label} · {a.pricing}
                <div className="muted">Why it matched: {a.reason} (fit {Math.round(a.score * 100)}%)</div>
                <button
                  type="button"
                  className="btn"
                  style={{ marginTop: 4 }}
                  disabled={!!switching || busy}
                  onClick={async () => {
                    setSwitching(a.agentId);
                    try {
                      await onSelectAgent(a.agentId);
                      setChoosing(false);
                    } finally {
                      setSwitching(null);
                    }
                  }}
                >
                  {switching === a.agentId ? "Switching…" : `Use ${a.agentName}`}
                </button>
              </li>
            ))}
          </ul>
          <p className="muted" style={{ margin: "4px 0 0" }}>Only agents ranked from this task's own AgentMarket candidates are offered. AgentPass checks your choice again before anything runs.</p>
        </div>
      )}
      {children}
      {(running || result) && sel && runnable && <ExecutionProgress task={task} hops={running ? liveHops ?? [] : result?.executionEvidence.kind === "oaw" ? result.executionEvidence.hops : []} approved={running || !!result?.approvedByUser} running={running} result={running ? null : result} />}
    </div>
  );
}

function MissionReceiptView({ receipt, missionId }: { receipt: NonNullable<PublicMission["receipt"]>; missionId: string }) {
  const list = (xs: string[]) => (xs.length ? xs.join(", ") : "—");
  const st = MISSION_STATUS[receipt.status];
  const currency = receipt.budget?.currency ?? "USD";
  return (
    <div className="section" aria-label="Mission receipt">
      <h3>Mission receipt</h3>
      <div className="summary small">
        <div className="row"><span>Mission</span><b>{receipt.goal}</b></div>
        <div className="row"><span>Status</span><span className={`badge ${st.cls}`}>{st.label}</span></div>
        <div className="row"><span>Agents selected</span><b>{list(receipt.agentsSelected)}</b></div>
        <div className="row"><span>Agents contacted</span><b>{list(receipt.agentsContacted)}</b></div>
        <div className="row"><span>Protocols used</span><b>{list(receipt.protocolsUsed)}</b></div>
        {receipt.tasks && (
          <ul style={{ margin: "6px 0" }} aria-label="Receipt tasks">
            {receipt.tasks.map((t) => (
              <li key={t.taskId}>
                {t.status === "completed" || t.status === "completed_with_limitations" ? "✓" : t.status === "not_executed" ? "–" : t.status === "action_required" ? "○" : "✕"} {t.intent} — {t.agentName ?? "no agent"}
                {t.protocol ? ` — ${t.protocol}` : ""} <span className="muted">({t.status === "not_executed" ? t.reason : RESULT_STATUS[t.status].label.toLowerCase()})</span>
              </li>
            ))}
          </ul>
        )}
        <div className="row"><span>Partner networks consulted</span><b>{receipt.peersCompleted.length ? list(receipt.peersCompleted) : "None"}</b></div>
        <div className="row"><span>Skipped</span><b>{receipt.peersSkipped.length ? receipt.peersSkipped.map((s) => `${s.name} — ${s.reason}`).join("; ") : "—"}</b></div>
        {receipt.peersDeclined.length > 0 && <div className="row"><span>Declined by you</span><b>{list(receipt.peersDeclined)}</b></div>}
        {receipt.peersFailed.length > 0 && <div className="row"><span>Failed</span><b>{receipt.peersFailed.map((s) => `${s.name} — ${s.reason}`).join("; ")}</b></div>}
        <div className="row"><span>Approvals granted</span><b>{list(receipt.approvalsGranted)}</b></div>
        <div className="row"><span>Consent cards</span><b>{receipt.consentCards.allowed} allowed · {receipt.consentCards.declined} declined</b></div>
        {receipt.modelModes.length > 0 && <div className="row"><span>OAW model calls</span><b>{receipt.modelCalls} ({receipt.modelModes.map((m) => (m === "byok" ? "your provider" : "test model, no AI")).join(", ")})</b></div>}
        <div className="row"><span>Execution time</span><b>{(receipt.durationMs / 1000).toFixed(1)} s</b></div>
        <div className="row"><span>Budget</span><b>{receipt.budget ? formatMoney(receipt.budget.amount, receipt.budget.currency) : "No budget stated"}</b></div>
        <div className="row"><span>Known committed cost</span><b>{formatMoney(receipt.knownCommittedCost, currency)}</b></div>
        <div className="row"><span>Pricing</span><b>{receipt.pricing.map((p) => `${p.agentName}: ${p.label}`).join("; ") || "—"}</b></div>
        <div className="row"><span>Created</span><b>{new Date(receipt.createdAt).toLocaleString()}</b></div>
        {receipt.limitations.length > 0 && (
          <>
            <b>Limitations</b>
            <ul style={{ margin: "4px 0 0" }}>
              {receipt.limitations.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <p className="small" style={{ marginTop: 8 }}>
        <Link to={`/activity?missionId=${encodeURIComponent(missionId)}`}>View technical trace</Link> · <Link to="/oaw">Open in OAW Lab</Link>
      </p>
    </div>
  );
}
