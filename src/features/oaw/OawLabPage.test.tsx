// TESTED WITH MOCK: the official runtime under jsdom with a stub fetch (see src/oaw/test/fakeOawWeb.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const apiMock = vi.hoisted(() => ({ listAgents: vi.fn(), evaluate: vi.fn(), recordOawActivity: vi.fn(), executeAgent: vi.fn(), executionPlan: vi.fn() }));
vi.mock("../../services/api/client", async (orig) => ({ ...(await orig<typeof import("../../services/api/client")>()), api: apiMock }));

import { OawLabPage, DEFAULT_OAW_REQUEST } from "./OawLabPage";
import { importedAgentFixture } from "../../test/fixtures";
import { CONTINUITY_BASE, FakeOawWeb, officialRuntime } from "../../oaw/test/fakeOawWeb";
import type { OawRuntimeModules } from "../../oaw/lifemissionOaw";

let web: FakeOawWeb;
let modules: OawRuntimeModules;
const SITE = location.origin;
const continuity = () => ({ ...importedAgentFixture(), id: "oaw-c379a4922a59cbb8" });
const pass = (decision: "allowed" | "approval_required" | "denied") => ({
  decision,
  reasons: [decision === "denied" ? "Agent verification is FAILED." : "Contacting the third-party agent network at https://toskaman.github.io requires the user's consent (Open Agentic Web §3.2)."],
  agentId: "oaw-c379a4922a59cbb8",
  capabilityId: "oaw.continuity-coordinator.network",
  mode: "action",
  requiresApproval: true,
  requiresMandate: false,
});

beforeEach(async () => {
  modules ??= (await officialRuntime()).modules as OawRuntimeModules;
  web = new FakeOawWeb(SITE);
  web.installBridge();
  vi.stubGlobal("fetch", web.fetch);
  Object.values(apiMock).forEach((f) => f.mockReset());
  apiMock.listAgents.mockResolvedValue([continuity()]);
  apiMock.evaluate.mockResolvedValue(pass("approval_required"));
  apiMock.recordOawActivity.mockImplementation(async (b: { executionId: string; events: unknown[] }) => ({ stored: b.events.length, executionId: b.executionId }));
});
afterEach(() => {
  web.dispose();
  vi.unstubAllGlobals();
});

const renderLab = () =>
  render(
    <MemoryRouter>
      <OawLabPage runtimeModules={modules} />
    </MemoryRouter>,
  );

const peerFetches = () => web.urls((u) => !u.startsWith(SITE));

describe("OAW Lab", () => {
  it("J. on page load: LifeMission's OAW status and the registry peer are shown, and no peer is contacted", async () => {
    renderLab();
    const status = await screen.findByLabelText("LifeMission OAW status");
    expect(await within(status).findByText(/front agent/)).toBeInTheDocument();
    expect(within(status).getByText("lifemission_orchestrator", { selector: "b" })).toBeInTheDocument();
    const peer = await screen.findByLabelText("Selected peer");
    expect(within(peer).getByText("https://toskaman.github.io")).toBeInTheDocument();
    expect(within(peer).getByText(`${CONTINUITY_BASE}/continuity_coordinator`)).toBeInTheDocument();
    expect(await within(peer).findByText("Ready")).toBeInTheDocument();
    // I. AgentPass requires approval: the run control stays disabled until the user approves.
    expect(screen.getByRole("button", { name: "Run OAW test" })).toBeDisabled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(peerFetches()).toEqual([]);
    expect(apiMock.executeAgent).not.toHaveBeenCalled();
  });

  it("G/I/M. Run OAW test: approval, then the runtime's consent card per hop, then the trace is saved — peer loaded from the registry's URL", async () => {
    const user = userEvent.setup();
    renderLab();
    await screen.findByText("Ready");
    expect(screen.getByLabelText("Request sent to the peer")).toHaveValue(DEFAULT_OAW_REQUEST);
    await user.click(screen.getByRole("checkbox", { name: /I approve LifeMission contacting CONTINUITY/ }));
    await user.click(screen.getByRole("button", { name: "Run OAW test" }));

    const first = await screen.findByRole("dialog");
    expect(within(first).getByRole("heading", { name: "Contact CONTINUITY Change Coordinator?" })).toBeInTheDocument();
    expect(within(first).getByText(/toskaman\.github\.io/, { selector: "b" })).toBeInTheDocument();
    expect(peerFetches()).toEqual([]); // consent precedes any contact

    // Allow every card the runtime shows (CONTINUITY, then each nested partner hop).
    for (let i = 0; i < 40 && !screen.queryByText("Completed"); i++) {
      const d = screen.queryByRole("dialog");
      if (d) await user.click(within(d).getByRole("button", { name: "Allow" }));
      else await act(() => new Promise((r) => setTimeout(r, 20)));
    }
    expect(await screen.findByText("Completed")).toBeInTheDocument();
    const exec = screen.getByLabelText("OAW execution");
    expect(within(exec).getAllByText(/ran in this browser/).length).toBeGreaterThanOrEqual(4);
    expect(within(screen.getByLabelText("Observed nested peer hops")).getByText(/PowerFlow/)).toBeInTheDocument();
    // G. The URLs fetched are the registry record's publisher URLs.
    expect(peerFetches()).toContain(`${CONTINUITY_BASE}/agent-manifest.json`);
    expect(apiMock.executeAgent).not.toHaveBeenCalled();
    expect(apiMock.executionPlan).not.toHaveBeenCalled();

    expect(await screen.findByText(/Saved \d+ activity events/)).toBeInTheDocument();
    const body = apiMock.recordOawActivity.mock.calls[0][0];
    expect(body.executionId).toMatch(/^oaw-[a-z0-9-]+$/);
    expect(JSON.stringify(body)).not.toContain(DEFAULT_OAW_REQUEST);
  });

  it("H. an AgentPass block disables the run and nothing is contacted", async () => {
    apiMock.evaluate.mockResolvedValue(pass("denied"));
    renderLab();
    expect(await screen.findByText("Blocked by AgentPass")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run OAW test" })).toBeDisabled();
    expect(peerFetches()).toEqual([]);
  });

  it("Decline on the consent card stops the run with a structured result and no peer contact", async () => {
    const user = userEvent.setup();
    renderLab();
    await screen.findByText("Ready");
    await user.click(screen.getByRole("checkbox", { name: /I approve/ }));
    await user.click(screen.getByRole("button", { name: "Run OAW test" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Decline" }));
    expect(await screen.findByText("consent_declined")).toBeInTheDocument();
    expect(peerFetches()).toEqual([]);
  });
});
