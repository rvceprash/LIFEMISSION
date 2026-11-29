// End-to-end consumer flow on the EXISTING LifeMission page. TESTED WITH MOCK: the API is mocked (the
// server side is covered by server/planner/planner.test.ts); the OAW runtime is the official one under
// jsdom with a stub web serving byte-for-byte snapshots of CONTINUITY and its peers (src/oaw/test).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const apiMock = vi.hoisted(() => ({
  planMission: vi.fn(),
  getMission: vi.fn(),
  missionActivity: vi.fn(),
  evaluate: vi.fn(),
  recordOawActivity: vi.fn(),
  recordMissionResult: vi.fn(),
  executeAgent: vi.fn(),
  executeMissionTask: vi.fn(),
  selectTaskAgent: vi.fn(),
  executionPlan: vi.fn(),
  discover: vi.fn(),
}));
vi.mock("../../services/api/client", async (orig) => ({ ...(await orig<typeof import("../../services/api/client")>()), api: apiMock }));

import { MissionPage } from "./MissionPage";
import { DemoProvider } from "../../app/providers/DemoProvider";
import { CONTINUITY_NETWORK_URL, FakeOawWeb, officialRuntime } from "../../oaw/test/fakeOawWeb";
import type { OawRuntimeModules } from "../../oaw/lifemissionOaw";
import { setSessionOawModel } from "../../oaw/sessionModel";
import { buildReceipt, computeMissionStatus, oawTaskStatus, resultLimitations, type Mission, type MissionPeerHop, type MissionTaskResult, type PlannedCandidate } from "../../../shared/missions";

const GOAL = "Move me from Louisville to Austin next month within a $3,000 setup budget";
const SITE = location.origin;
let web: FakeOawWeb;
let modules: OawRuntimeModules;

const continuity = (): PlannedCandidate => ({
  agentId: "oaw-c379a4922a59cbb8",
  agentName: "CONTINUITY Change Coordinator",
  providerName: "CONTINUITY Change Coordinator",
  protocol: "open-agentic-web",
  sources: ["open-agentic-web"],
  verificationStatus: "PARTIALLY_VERIFIED",
  executionState: "EXECUTABLE_NOW",
  capabilityId: "oaw.continuity-coordinator.network",
  capabilityName: "continuity_coordinator network (front man continuity_orchestrator)",
  score: 0.88,
  reason: "Best executable match for cross-provider relocation coordination.",
  matchedSkills: [],
  agentPass: { decision: "approval_required", reasons: ["Contacting the third-party agent network at https://toskaman.github.io requires the user's consent (Open Agentic Web §3.2)."] },
  pricing: "Pricing not published by provider",
  pricingInfo: { type: "unspecified", source: "external" },
  networkUrl: CONTINUITY_NETWORK_URL,
  badges: ["open-agentic-web", "partially-verified", "executable", "approval-required"],
});

const planned = (): Omit<Mission, "ownerUid"> => ({
  id: "m-reloc",
  originalRequest: GOAL,
  goal: "Relocate to Austin",
  summary: "",
  status: "AWAITING_APPROVAL",
  constraints: { location: "Austin", deadline: "next month" },
  budget: { amount: 3000, currency: "USD" },
  planner: { provider: "anthropic", model: "claude-opus-5-5", registryAgents: 68, executableAgents: 23 },
  error: null,
  executionStarted: false,
  createdAt: "2026-11-29T12:00:00.000Z",
  updatedAt: "2026-11-29T12:00:00.000Z",
  tasks: [
    {
      id: "task_1", intent: "Coordinate relocation services", description: "Ask MoveCo Express, PermitFlow Civic Prep, HomeConnect Fiber, and PowerFlow Energy what relocation services each offers.",
      searchTerms: ["relocation"], effect: "action", requiredCapabilities: [], optionalCapabilities: [], status: "approval_required", selected: continuity(), alternatives: [],
      discovery: { matched: 5, candidatePool: 3, excluded: [] }, note: null,
    },
    {
      id: "task_2", intent: "Find an apartment in Austin", description: "Find rental apartments in Austin.", searchTerms: ["apartment"], effect: "read", requiredCapabilities: [], optionalCapabilities: [],
      status: "unassigned", selected: null, alternatives: [], discovery: { matched: 0, candidatePool: 0, excluded: [] }, note: "No executable agent in AgentMarket matches this task yet.",
    },
  ],
  selectedAgents: [{ agentId: "oaw-c379a4922a59cbb8", agentName: "CONTINUITY Change Coordinator", protocol: "open-agentic-web", badges: ["open-agentic-web", "partially-verified", "executable", "approval-required"], taskIds: ["task_1"] }],
});

/** The server's result handling, mirrored with the same shared functions (server tests cover the real route). */
function serverRecords(m: Omit<Mission, "ownerUid">, body: Record<string, unknown>) {
  const taskId = String(body.taskId ?? "task_1");
  const sel = m.tasks.find((t) => t.id === taskId)!.selected!;
  const hops = body.hops as MissionPeerHop[];
  const base = {
    status: oawTaskStatus(body.ok === true, hops, sel.networkUrl!, sel.agentName, body.requestedInput === true),
    agentName: sel.agentName,
    error: (body.error as MissionTaskResult["error"]) ?? null,
    executionEvidence: { kind: "oaw" as const, runtime: "official-oaw-browser-runtime" as const, networkUrl: sel.networkUrl!, modelMode: body.modelMode as "byok" | "runtime-mock", modelCalls: Number(body.modelCalls), consent: body.consent as { allowed: number; declined: number }, hops, requestedInput: body.requestedInput === true },
  };
  const r: MissionTaskResult = {
    missionId: m.id, taskId, agentId: sel.agentId, protocol: "open-agentic-web", ...base, result: (body.resultText as string) ?? null, approvedByUser: body.approvedByUser === true,
    agentPassDecision: "approval_required", executionId: String(body.executionId), startedAt: String(body.startedAt), completedAt: String(body.completedAt), durationMs: Number(body.latencyMs),
    limitations: resultLimitations(base), pricing: sel.pricing,
  };
  return withResult(m, r);
}

/** Server-side bookkeeping mirrored with the shared functions: merge a result, recompute status and receipt. */
function withResult(m: Omit<Mission, "ownerUid">, r: MissionTaskResult) {
  const next = { ...m, ownerUid: "u1", results: [...(m.results ?? []).filter((x) => x.taskId !== r.taskId), r], executionStarted: true };
  const status = computeMissionStatus(next);
  const out = { ...next, status };
  const { ownerUid: _o, ...pub } = { ...out, receipt: ["COMPLETED", "COMPLETED_WITH_LIMITATIONS", "FAILED"].includes(status) ? buildReceipt(out, "2026-11-29T12:01:00.000Z") : null };
  return pub;
}

beforeEach(async () => {
  modules ??= (await officialRuntime()).modules as OawRuntimeModules;
  web = new FakeOawWeb(SITE);
  web.installBridge();
  vi.stubGlobal("fetch", web.fetch);
  localStorage.clear();
  sessionStorage.clear();
  setSessionOawModel(null);
  Object.values(apiMock).forEach((f) => f.mockReset());
  apiMock.planMission.mockImplementation(async (_t: string, onStage?: (s: string, st: string) => void) => {
    for (const s of ["interpret", "discover", "readiness", "match", "authorize", "team"]) {
      onStage?.(s, "started");
      onStage?.(s, "completed");
    }
    return planned();
  });
  apiMock.missionActivity.mockResolvedValue([]);
  apiMock.evaluate.mockResolvedValue({ decision: "approval_required", reasons: ["consent required"], agentId: "oaw-c379a4922a59cbb8", capabilityId: "oaw.continuity-coordinator.network", mode: "action", requiresApproval: true, requiresMandate: false });
  apiMock.recordOawActivity.mockImplementation(async (b: { executionId: string; events: unknown[] }) => ({ stored: b.events.length, executionId: b.executionId }));
  apiMock.recordMissionResult.mockImplementation(async (_id: string, body: Record<string, unknown>) => serverRecords(planned(), body));
});
afterEach(() => {
  web.dispose();
  vi.unstubAllGlobals();
});

const renderMission = (state: Record<string, unknown> = { goal: GOAL, autoPlan: true }) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: "/mission", state }]}>
      <DemoProvider>
        <Routes>
          <Route path="/mission" element={<MissionPage runtimeModules={modules} />} />
          <Route path="/activity" element={<p>activity page</p>} />
        </Routes>
      </DemoProvider>
    </MemoryRouter>,
  );
const peerFetches = () => web.urls((u) => !u.startsWith(SITE));

async function allowAllCards(user: ReturnType<typeof userEvent.setup>, until: () => boolean) {
  for (let i = 0; i < 60 && !until(); i++) {
    const d = screen.queryByRole("dialog");
    if (d) await user.click(within(d).getByRole("button", { name: "Allow" }));
    else await act(() => new Promise((r) => setTimeout(r, 20)));
  }
}

describe("LifeMission end-to-end consumer flow", () => {
  it("C/D/E/G/P/Q/R/S/T: the real plan is primary, truthful, and nothing runs at planning time", async () => {
    renderMission();
    const plan = await screen.findByLabelText("Mission plan preview");
    expect(apiMock.planMission).toHaveBeenCalledWith(GOAL, expect.any(Function));
    expect(within(plan).getByRole("heading", { name: "Relocate to Austin" })).toBeInTheDocument();
    expect(within(plan).getByText("Awaiting your approval")).toBeInTheDocument();
    // E. The OAW agent the planner selected, with protocol / readiness / AgentPass.
    const t1 = within(plan).getByLabelText("Task 1");
    expect(within(t1).getByText("CONTINUITY Change Coordinator")).toBeInTheDocument();
    expect(within(t1).getByText("Open Agentic Web")).toBeInTheDocument();
    expect(within(t1).getByText("Executable")).toBeInTheDocument();
    expect(within(t1).getByText("Requires your approval")).toBeInTheDocument();
    expect(within(t1).getByText(/Best executable match for cross-provider relocation coordination/)).toBeInTheDocument();
    expect(within(within(plan).getByLabelText("Task 2")).getByText("No executable agent found", { selector: "b" })).toBeInTheDocument();
    // Team from the planner's selections.
    expect(within(plan).getByLabelText("Team member CONTINUITY Change Coordinator")).toHaveTextContent(/Open Agentic Web.*Executable now.*Partially verified.*Requires your approval/);
    // P/Q/T. Truthful economics.
    const econ = within(plan).getByLabelText("Mission economics");
    expect(econ).toHaveTextContent("Budget limit$3,000");
    expect(econ).toHaveTextContent("Known committed cost$0");
    expect(econ).toHaveTextContent("Remaining authorityNot calculated — provider pricing unknown");
    expect(econ).toHaveTextContent("CONTINUITY Change Coordinator: Pricing not published by provider");
    expect(econ).toHaveTextContent("Cannot fully evaluate yet");
    // C/D/R/S. No demo content mixed into the real mission.
    for (const demo of ["ApartmentScout", "MovePlanner", "FiberFinder", "$487", "$8.40", "$2,991.60", "Review $487"]) expect(document.body.textContent).not.toContain(demo);
    expect(screen.getByRole("button", { name: "View demo mission (simulated)" })).toBeInTheDocument();
    // G/H. No OAW contact during planning or before approval.
    expect(peerFetches()).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(apiMock.recordMissionResult).not.toHaveBeenCalled();
  });

  it("shows only planning stages the server has reported", async () => {
    let finish!: (m: unknown) => void;
    apiMock.planMission.mockImplementation((_t: string, onStage: (s: string, st: string) => void) => {
      onStage("interpret", "started");
      onStage("interpret", "completed");
      onStage("discover", "started");
      return new Promise((r) => (finish = r));
    });
    renderMission();
    const progress = await screen.findByLabelText("Planning progress");
    expect(progress).toHaveTextContent("✓ Understanding your goal");
    expect(progress).toHaveTextContent("… Finding capable agents…");
    expect(progress).toHaveTextContent("○ Checking execution readiness");
    expect(progress).toHaveTextContent("○ Building your agent team");
    await act(async () => finish(planned()));
    expect(await screen.findByLabelText("Mission plan preview")).toBeInTheDocument();
  });

  it("F/H/I/J/K/L/M/N/O/W: approve → model step → OAW consent per hop → browser execution → results → receipt", async () => {
    const user = userEvent.setup();
    renderMission();
    const plan = await screen.findByLabelText("Mission plan preview");
    await user.click(within(plan).getByRole("button", { name: "Approve & Run" }));
    // A model step (OAW runtime model), not a silent default.
    const step = await screen.findByLabelText("Choose AI model");
    expect(peerFetches()).toEqual([]);
    await user.click(within(step).getByRole("radio", { name: /test model/ }));
    await user.click(within(step).getByRole("button", { name: "Continue" }));
    // J. The runtime's consent card precedes any contact.
    const card = await screen.findByRole("dialog");
    expect(within(card).getByRole("heading", { name: "Contact CONTINUITY Change Coordinator?" })).toBeInTheDocument();
    expect(peerFetches()).toEqual([]);
    expect(apiMock.evaluate).toHaveBeenCalledWith("oaw-c379a4922a59cbb8", "oaw.continuity-coordinator.network");
    await allowAllCards(user, () => !!screen.queryByLabelText("Mission receipt"));

    // K/L/M. Progress derived from the runtime trace.
    const progress = within(screen.getByLabelText("Task 1")).getByLabelText("Coordinating task task_1");
    expect(progress).toHaveTextContent("✓ You approved CONTINUITY Change Coordinator");
    expect(progress).toHaveTextContent("✓ CONTINUITY Change Coordinator connected");
    for (const p of ["MoveCo Express", "PermitFlow Civic Prep", "HomeConnect Fiber"]) expect(progress).toHaveTextContent(new RegExp(`✓ ${p}[^✓]*consulted`));
    expect(progress).toHaveTextContent("○ PowerFlow Energy deferred — runtime interaction limit");
    expect(progress).not.toHaveTextContent(/PowerFlow Energy[^○✓]*consulted/);

    // I. Browser execution: the peers' files came straight from the publishers; no LifeMission API/adapter in the path.
    expect(peerFetches()).toContain("https://toskaman.github.io/continuity-agentic-web/agent-manifest.json");
    expect(web.urls((u) => /\/api\/|\/oaw\/|:8787/.test(u))).toEqual([]);
    expect(apiMock.executeAgent).not.toHaveBeenCalled();
    expect(apiMock.executionPlan).not.toHaveBeenCalled();

    // N. The runtime's actual answer.
    const results = screen.getByLabelText("Mission results");
    expect(results).toHaveTextContent("Coordinate relocation services — answer from CONTINUITY Change Coordinator");
    expect(results).toHaveTextContent("(mock summary)");
    expect(results).toHaveTextContent(/Test model \(no AI\)/);

    // O. The receipt from the real execution metadata.
    const body = apiMock.recordMissionResult.mock.calls[0][1];
    const receipt = screen.getByLabelText("Mission receipt");
    expect(receipt).toHaveTextContent("StatusCompleted with limitations");
    expect(receipt).toHaveTextContent("Agents contactedCONTINUITY Change Coordinator");
    expect(receipt).toHaveTextContent(/Partner networks consultedMoveCo Express[^,]*, PermitFlow Civic Prep[^,]*, HomeConnect Fiber/);
    expect(receipt).not.toHaveTextContent(/Partner networks consulted[^S]*PowerFlow/);
    expect(receipt).toHaveTextContent("Protocols usedOpen Agentic Web");
    expect(receipt).toHaveTextContent("SkippedPowerFlow Energy — runtime interaction limit");
    expect(receipt).toHaveTextContent(`OAW model calls${body.modelCalls} (test model, no AI)`);
    expect(receipt).toHaveTextContent(`Execution time${(body.latencyMs / 1000).toFixed(1)} s`);
    expect(receipt).toHaveTextContent("Budget$3,000");
    expect(receipt).toHaveTextContent("Find an apartment in Austin: no executable agent found.");
    expect(within(receipt).getByRole("link", { name: "View technical trace" })).toHaveAttribute("href", "/activity?missionId=m-reloc");
    expect(within(receipt).getByRole("link", { name: "Open in OAW Lab" })).toHaveAttribute("href", "/oaw");
    // Contacted peers now appear as unknown pricing; still no remaining-authority figure.
    const econ = screen.getByLabelText("Mission economics");
    expect(econ).toHaveTextContent(/MoveCo Express Assistant \(via CONTINUITY Change Coordinator\): Pricing not published by provider/);
    expect(econ).toHaveTextContent("Not calculated — provider pricing unknown");
    expect(document.body.textContent).not.toMatch(/\$487|\$8\.40/);

    // W. Activity persisted (trace + result), linked to the mission; never the request text.
    expect(apiMock.recordOawActivity).toHaveBeenCalledWith(expect.objectContaining({ missionId: "m-reloc", executionId: expect.stringMatching(/^oaw-/) }));
    const trace = apiMock.recordOawActivity.mock.calls[0][0];
    expect(trace.events.map((e: { eventType: string }) => e.eventType)).toEqual(expect.arrayContaining(["agentpass.approval.granted", "oaw.consent.granted", "oaw.peer.network.loaded", "oaw.peer.observed", "oaw.peer.skipped", "oaw.execution.completed"]));
    expect(JSON.stringify(trace)).not.toContain(planned().tasks[0].description);
    expect(body).toMatchObject({ taskId: "task_1", agentId: "oaw-c379a4922a59cbb8", approvedByUser: true, ok: true, modelMode: "runtime-mock" });
  });

  it("H. declining the OAW consent card contacts nothing and the task can be retried", async () => {
    const user = userEvent.setup();
    renderMission();
    const plan = await screen.findByLabelText("Mission plan preview");
    await user.click(within(plan).getByRole("button", { name: "Approve & Run" }));
    await user.click(within(await screen.findByLabelText("Choose AI model")).getByRole("radio", { name: /test model/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Decline" }));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(peerFetches()).toEqual([]);
    expect(screen.getByLabelText("Task 1")).toHaveTextContent("Not completed");
  });

  it("U/V: a BYOK key goes only to the chosen provider and is never stored or reported", async () => {
    const KEY = "sk-test-NOT-A-REAL-KEY-0987654321";
    web.routes.set("https://router.test/v1/chat/completions", () => new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 }));
    const user = userEvent.setup();
    renderMission();
    const plan = await screen.findByLabelText("Mission plan preview");
    await user.click(within(plan).getByRole("button", { name: "Approve & Run" }));
    await user.type(screen.getByLabelText("Provider API key"), KEY);
    await user.type(screen.getByLabelText(/Provider URL/), "https://router.test/v1");
    await user.type(screen.getByLabelText(/Model \(optional\)/), "test-model");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await allowAllCards(user, () => apiMock.recordMissionResult.mock.calls.length > 0);
    await screen.findByRole("button", { name: "Try again" });
    expect(new Set(web.requests.filter((r) => r.hasAuthorization).map((r) => new URL(r.url).host))).toEqual(new Set(["router.test"]));
    const everything = JSON.stringify([apiMock.recordOawActivity.mock.calls, apiMock.recordMissionResult.mock.calls, { ...localStorage }, { ...sessionStorage }, document.cookie]);
    expect(everything).not.toContain(KEY);
  });

  it("V. no server-side LLM credential is referenced by browser code", () => {
    const sources = import.meta.glob(["/src/**/*.{ts,tsx}", "!/src/**/*.test.{ts,tsx}"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    for (const [file, text] of Object.entries(sources)) {
      expect(text, file).not.toMatch(/process\.env/);
      for (const m of text.matchAll(/import\.meta\.env\.([A-Z_]+)/g)) expect(m[1], file).toMatch(/^(VITE_[A-Z_]+|DEV|PROD|MODE)$/);
    }
  });
});


describe("Protocol-neutral mission execution (A2A + OAW) and session key reuse", () => {
  const fodda = (): PlannedCandidate => ({
    ...continuity(), agentId: "nanda-fodda", agentName: "Fodda Research Agent", providerName: "Fodda", protocol: "a2a", sources: ["a2a", "nanda"], capabilityId: "a2a.fodda.research", capabilityName: "Deep research",
    reason: "Deep multi-source research can compare moving methods.", networkUrl: null, agentPass: { decision: "approval_required", reasons: ["Sending a task to the third-party A2A agent requires your approval."] },
    badges: ["a2a", "nanda", "partially-verified", "executable", "approval-required"],
  });
  const mixed = (): Omit<Mission, "ownerUid"> => {
    const m = planned();
    m.tasks = [{ ...m.tasks[0], id: "task_1", intent: "Plan moving options", selected: fodda() }, { ...m.tasks[0], id: "task_2", intent: "Arrange the move" }];
    m.selectedAgents = [
      { agentId: "nanda-fodda", agentName: "Fodda Research Agent", protocol: "a2a", badges: fodda().badges, taskIds: ["task_1"] },
      { ...m.selectedAgents[0], taskIds: ["task_2"] },
    ];
    return m;
  };
  let current: Omit<Mission, "ownerUid">;
  beforeEach(() => {
    current = mixed();
    apiMock.planMission.mockImplementation(async () => current);
    apiMock.recordMissionResult.mockImplementation(async (_id: string, body: Record<string, unknown>) => (current = serverRecords(current, body)));
    apiMock.executeMissionTask.mockImplementation(async (_id: string, taskId: string, approve: boolean) => {
      if (!approve) throw new Error("approval required");
      const sel = current.tasks.find((t) => t.id === taskId)!.selected!;
      const base = { status: "completed" as const, agentName: sel.agentName, error: null, executionEvidence: { kind: "a2a" as const, adapter: "server-a2a-adapter" as const, version: "0.3", binding: "JSONRPC", endpointDomain: "fodda.example", method: "SendMessage" as const, remoteTaskId: "t-9", remoteState: "completed", httpStatus: 200, routerExecutionId: "r1" } };
      const r: MissionTaskResult = { missionId: current.id, taskId, agentId: sel.agentId, protocol: "a2a", ...base, result: "Fodda: compare full-service movers, portable containers and truck rental.", approvedByUser: true, agentPassDecision: "approval_required", executionId: "a2a-r1", startedAt: "", completedAt: "", durationMs: 2100, limitations: [], pricing: sel.pricing };
      return (current = withResult(current, r));
    });
  });

  it("1/2/4/6/7: an A2A task gets Approve & Run, runs on the server channel (no OAW model, no browser peer contact); then the OAW task; one receipt lists both", async () => {
    const user = userEvent.setup();
    renderMission();
    const plan = await screen.findByLabelText("Mission plan preview");
    const t1 = within(plan).getByLabelText("Task 1");
    expect(within(t1).getByText("A2A")).toBeInTheDocument();
    await user.click(within(t1).getByRole("button", { name: "Approve & Run" }));
    expect(apiMock.executeMissionTask).toHaveBeenCalledWith("m-reloc", "task_1", true);
    expect(screen.queryByLabelText("Choose AI model")).toBeNull();
    expect(peerFetches()).toEqual([]);
    expect(await screen.findByLabelText("Result for task_1")).toHaveTextContent("Fodda: compare full-service movers");
    expect(screen.getByLabelText("Task 1")).toHaveTextContent("Completed");
    expect(screen.queryByLabelText("Mission receipt")).toBeNull(); // the OAW task has not run yet

    await user.click(within(screen.getByLabelText("Task 2")).getByRole("button", { name: "Approve & Run" }));
    await user.click(within(await screen.findByLabelText("Choose AI model")).getByRole("radio", { name: /test model/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await allowAllCards(user, () => !!screen.queryByLabelText("Mission receipt"));
    const receipt = screen.getByLabelText("Mission receipt");
    expect(receipt).toHaveTextContent("Protocols usedA2A, Open Agentic Web");
    expect(receipt).toHaveTextContent("Agents contactedFodda Research Agent, CONTINUITY Change Coordinator");
    const tasks = within(receipt).getByLabelText("Receipt tasks");
    expect(tasks).toHaveTextContent("✓ Plan moving options — Fodda Research Agent — A2A");
    expect(tasks).toHaveTextContent(/Arrange the move — CONTINUITY Change Coordinator — Open Agentic Web/);
    // 8. Unknown pricing stays unknown for both protocols.
    expect(screen.getByLabelText("Mission economics")).toHaveTextContent("Fodda Research Agent: Pricing not published by provider");
    expect(screen.getByLabelText("Mission economics")).toHaveTextContent("Not calculated — provider pricing unknown");
  });

  it("9/10: a BYOK key entered once is reused for the next OAW task in this page session and never reaches the server", async () => {
    const KEY = "sk-test-SESSION-ONLY-KEY-1122334455";
    web.routes.set("https://router.test/v1/chat/completions", () => new Response("{}", { status: 401 }));
    current = planned();
    current.tasks = [current.tasks[0], { ...current.tasks[0], id: "task_2", intent: "Coordinate utilities" }];
    const user = userEvent.setup();
    renderMission();
    const plan = await screen.findByLabelText("Mission plan preview");
    await user.click(within(within(plan).getByLabelText("Task 1")).getByRole("button", { name: "Approve & Run" }));
    await user.type(screen.getByLabelText("Provider API key"), KEY);
    await user.type(screen.getByLabelText(/Provider URL/), "https://router.test/v1");
    await user.type(screen.getByLabelText(/Model \(optional\)/), "m");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await allowAllCards(user, () => apiMock.recordMissionResult.mock.calls.length > 0);
    await within(screen.getByLabelText("Task 1")).findByRole("button", { name: "Try again" });
    // Second OAW task: straight to the runtime's consent card, no model step.
    await user.click(within(screen.getByLabelText("Task 2")).getByRole("button", { name: "Approve & Run" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByLabelText("Choose AI model")).toBeNull();
    await allowAllCards(user, () => apiMock.recordMissionResult.mock.calls.length > 1);
    const authHosts = new Set(web.requests.filter((r) => r.hasAuthorization).map((r) => new URL(r.url).host));
    expect(authHosts).toEqual(new Set(["router.test"]));
    const toServer = JSON.stringify([apiMock.recordOawActivity.mock.calls, apiMock.recordMissionResult.mock.calls, apiMock.executeMissionTask.mock.calls, apiMock.planMission.mock.calls]);
    expect(toServer).not.toContain(KEY);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href])).not.toContain(KEY);
  });
});


describe("Credential gate → Try another agent (alternatives only from the task's validated candidates)", () => {
  const a2a = (name: string, id: string, extra: Partial<PlannedCandidate> = {}): PlannedCandidate => ({
    ...continuity(), agentId: id, agentName: name, providerName: name, protocol: "a2a", sources: ["a2a", "nanda"], capabilityId: `a2a.${id}`, capabilityName: "Research",
    reason: `${name} researches the web.`, networkUrl: null, credentialRequirement: "UNKNOWN", missionUsability: "READY",
    agentPass: { decision: "approval_required", reasons: ["Sending a task to the third-party A2A agent requires your approval."] }, badges: ["a2a", "executable", "approval-required"], ...extra,
  });
  let current: Omit<Mission, "ownerUid">;
  beforeEach(() => {
    current = planned();
    current.tasks = [{ ...current.tasks[0], intent: "Compare moving options", selected: a2a("Fodda Research Agent", "fodda"), alternatives: [a2a("Bot Matchmaker", "bot", { score: 0.6 }), { ...continuity(), score: 0.55 }] }];
    current.selectedAgents = [{ agentId: "fodda", agentName: "Fodda Research Agent", protocol: "a2a", badges: ["a2a"], taskIds: ["task_1"] }];
    apiMock.planMission.mockImplementation(async () => current);
    apiMock.executeMissionTask.mockImplementation(async (_id: string, taskId: string) => {
      const sel = current.tasks[0].selected!;
      const base = { status: "action_required" as const, agentName: sel.agentName, error: null, executionEvidence: { kind: "a2a" as const, adapter: "server-a2a-adapter" as const, version: "0.3", binding: "JSONRPC", endpointDomain: "mcp.fodda.ai", method: "SendMessage" as const, remoteTaskId: "t", remoteState: "completed", httpStatus: 200, routerExecutionId: "r", credentialGate: true } };
      const r: MissionTaskResult = { missionId: current.id, taskId, agentId: sel.agentId, protocol: "a2a", ...base, result: "Fodda A2A endpoint is operational. Provide an API key via Authorization for full access.", approvedByUser: true, agentPassDecision: "approval_required", executionId: "a2a-r", startedAt: "", completedAt: "", durationMs: 200, limitations: resultLimitations(base), pricing: sel.pricing };
      return (current = withResult(current, r));
    });
    // Mirrors the server: only one of the task's own alternatives can be selected; its previous result is superseded.
    apiMock.selectTaskAgent.mockImplementation(async (_id: string, taskId: string, agentId: string) => {
      const t = current.tasks.find((x) => x.id === taskId)!;
      const next = t.alternatives.find((a) => a.agentId === agentId);
      if (!next) throw new Error("NOT_A_CANDIDATE");
      const tasks = current.tasks.map((x) => (x.id === taskId ? { ...x, selected: next, alternatives: [x.selected!, ...x.alternatives.filter((a) => a.agentId !== agentId)] } : x));
      current = { ...current, tasks, results: [], receipt: null, status: "AWAITING_APPROVAL" };
      return current;
    });
    apiMock.recordMissionResult.mockImplementation(async (_id: string, body: Record<string, unknown>) => (current = serverRecords(current, body)));
  });

  it("6/7/10: credential gate → Needs more information; only the task's ranked alternatives are offered; switching to OAW runs in the browser runtime", async () => {
    const user = userEvent.setup();
    renderMission();
    const plan = await screen.findByLabelText("Mission plan preview");
    await user.click(within(within(plan).getByLabelText("Task 1")).getByRole("button", { name: "Approve & Run" }));
    const t1 = () => screen.getByLabelText("Task 1");
    await within(t1()).findByText("Needs more information");
    expect(within(t1()).getByText("Needs API credential")).toBeInTheDocument();
    expect(within(t1()).getByRole("button", { name: "Provide credential" })).toBeDisabled();
    await user.click(within(t1()).getByRole("button", { name: "Try another agent" }));
    const list = within(t1()).getByLabelText("Other agents for task 1");
    // 7. Exactly the task's own validated alternatives, with the decision details.
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["Use Bot Matchmaker", "Use CONTINUITY Change Coordinator"]);
    expect(list).toHaveTextContent(/Bot Matchmaker · A2A · Executable · Partially verified · Credential: unknown · AgentPass: Requires your approval · Pricing not published by provider/);
    expect(list).toHaveTextContent(/CONTINUITY Change Coordinator · Open Agentic Web/);
    expect(list).toHaveTextContent("Why it matched: Bot Matchmaker researches the web. (fit 60%)");
    await user.click(within(list).getByRole("button", { name: "Use CONTINUITY Change Coordinator" }));
    expect(apiMock.selectTaskAgent).toHaveBeenCalledWith("m-reloc", "task_1", "oaw-c379a4922a59cbb8");
    // 10. The switched OAW agent runs through the browser runtime (model step, consent), not the server channel.
    await user.click(await within(t1()).findByRole("button", { name: "Approve & Run" }));
    await user.click(within(await screen.findByLabelText("Choose AI model")).getByRole("radio", { name: /test model/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(peerFetches()).toEqual([]);
    await allowAllCards(user, () => apiMock.recordMissionResult.mock.calls.length > 0);
    expect(peerFetches()).toContain("https://toskaman.github.io/continuity-agentic-web/agent-manifest.json");
    expect(apiMock.executeMissionTask).toHaveBeenCalledTimes(1); // only the original Fodda run used the server channel
    expect(await screen.findByLabelText("Result for task_1")).toHaveTextContent("answer from CONTINUITY Change Coordinator");
  });
});
