import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

// ---- Fake Firebase Auth: the real AuthProvider/RequireAuth logic runs against it. ----
type FakeUser = { uid: string; displayName: string | null; email: string | null };
const fake = vi.hoisted(() => ({
  user: null as FakeUser | null,
  listeners: new Set<(u: FakeUser | null) => void>(),
  set(u: FakeUser | null) {
    this.user = u;
    this.listeners.forEach((l) => l(u));
  },
}));

vi.mock("../services/firebase/config", () => ({ isFirebaseConfigured: true, auth: {}, app: {} }));
vi.mock("firebase/auth", () => ({
  GoogleAuthProvider: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: FakeUser | null) => void) => {
    fake.listeners.add(cb);
    cb(fake.user);
    return () => fake.listeners.delete(cb);
  },
  signInWithPopup: async () => fake.set({ uid: "u1", displayName: "Ada Lovelace", email: "ada@example.com" }),
  signInWithEmailAndPassword: async () => fake.set({ uid: "u2", displayName: null, email: "grace@example.com" }),
  createUserWithEmailAndPassword: async () => fake.set({ uid: "u3", displayName: null, email: "new@example.com" }),
  signOut: async () => fake.set(null),
}));

// ---- Backend API mock (the real backend is covered by server/*.test.ts) ----
const apiMock = vi.hoisted(() => ({
  analyze: vi.fn(),
  updateDraft: vi.fn(),
  testDraft: vi.fn(),
  publishDraft: vi.fn(),
  listAgents: vi.fn(),
  discover: vi.fn(),
  evaluate: vi.fn(),
  executionPlan: vi.fn(),
  previewSource: vi.fn(),
  listActivity: vi.fn(),
  executeAgent: vi.fn(),
  listSources: vi.fn(),
  testSource: vi.fn(),
  addSource: vi.fn(),
  syncSource: vi.fn(),
  setSourceEnabled: vi.fn(),
  getDraft: vi.fn(),
  planMission: vi.fn(),
  getMission: vi.fn(),
  missionActivity: vi.fn(),
  executionReadiness: vi.fn(),
  recordMissionResult: vi.fn(),
  recordOawActivity: vi.fn(),
}));
vi.mock("../services/api/client", async (orig) => ({ ...(await orig<typeof import("../services/api/client")>()), api: apiMock }));

import { App } from "./App";
import { ApiError } from "../services/api/client";
import { candidateFixture, communityAgentFixture, draftFixture, existingDraftFixture, importedAgentFixture, marketAgentFixture, reviewed } from "../test/fixtures";

const ADA: FakeUser = { uid: "u1", displayName: "Ada Lovelace", email: "ada@example.com" };

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

beforeEach(() => {
  localStorage.clear();
  fake.user = null;
  fake.listeners.clear();
  Object.values(apiMock).forEach((m) => m.mockReset());
  apiMock.listAgents.mockResolvedValue([]);
  apiMock.listSources.mockResolvedValue([]);
  apiMock.listActivity.mockResolvedValue([]);
  apiMock.missionActivity.mockResolvedValue([]);
  apiMock.executionReadiness.mockResolvedValue({ counts: { EXECUTABLE_NOW: 0, ADAPTER_REQUIRED: 0, DISCOVERY_ONLY: 0, UNAVAILABLE: 0 }, groups: { EXECUTABLE_NOW: [], ADAPTER_REQUIRED: [], DISCOVERY_ONLY: [], UNAVAILABLE: [] } });
});

describe("auth gate", () => {
  it.each(["/", "/mission", "/market", "/pass", "/agentify", "/business", "/activity", "/nope"])(
    "signed-out visit to %s shows only the login page",
    (path) => {
      renderAt(path);
      expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    },
  );

  it("returns to the requested page after Google sign-in", async () => {
    const user = userEvent.setup();
    renderAt("/market");
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByRole("heading", { level: 1, name: "AgentMarket" })).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
  });

  it("signing out from any page goes to the login page", async () => {
    fake.user = ADA;
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.click(screen.getByRole("button", { name: /Sign out/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByText("You have been signed out.")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();

    // Next sign-in lands on Home, not the page they signed out from.
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Platform Home" })).toBeInTheDocument();
  });

  it("signed-in users visiting /login are sent to Home", () => {
    fake.user = ADA;
    renderAt("/login");
    expect(screen.getByRole("heading", { level: 1, name: "Platform Home" })).toBeInTheDocument();
  });

  it("an external sign-out (e.g. token revoked) also returns to login", async () => {
    fake.user = ADA;
    renderAt("/pass");
    act(() => fake.set(null));
    expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
  });
});

describe("signed-in app", () => {
  beforeEach(() => {
    fake.user = ADA;
  });

  it.each([
    ["/", "Platform Home"],
    ["/mission", "LifeMission"],
    ["/market", "AgentMarket"],
    ["/pass", "AgentPass"],
    ["/agentify", "Agentify"],
    ["/business", "Business Console"],
    ["/activity", "Agent Activity"],
  ])("renders %s", (path, title) => {
    renderAt(path);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText("User:")).toBeInTheDocument();
  });

  it("opens the AgentPass modal, authorizes, and commits the sandbox amount", async () => {
    const user = userEvent.setup();
    renderAt("/mission");
    await user.click(screen.getByRole("button", { name: "View demo mission (simulated)" }));
    await user.click(screen.getByRole("button", { name: "Review $487" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Authorize once" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("$2,504.60")).toBeInTheDocument();
  });

  it("closes the modal on Escape without deciding", async () => {
    const user = userEvent.setup();
    renderAt("/mission");
    await user.click(screen.getByRole("button", { name: "View demo mission (simulated)" }));
    await user.click(screen.getByRole("button", { name: "Review $487" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review $487" })).toBeInTheDocument();
  });

});

describe("Agentify (real backend flow, API mocked)", () => {
  beforeEach(() => {
    fake.user = ADA;
  });

  it("shows 'Website could not be verified.' and generates nothing when the site cannot be reached", async () => {
    apiMock.analyze.mockRejectedValue(new ApiError(422, "DNS_FAILED", "We couldn't resolve this website."));
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.type(screen.getByLabelText("Business website"), "flightboosssss2322323kingapp.com");
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Website could not be verified.")).toBeInTheDocument();
    expect(within(alert).getByText("We couldn't resolve this website.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish to AgentMarket" })).not.toBeInTheDocument();
    expect(apiMock.analyze).toHaveBeenCalledWith(expect.objectContaining({ url: "flightboosssss2322323kingapp.com", demo: false }), expect.any(Function));
  });

  it("shows evidence-backed capabilities with correct modes and gates Publish on review", async () => {
    const draft = draftFixture();
    apiMock.analyze.mockResolvedValue(draft);
    apiMock.updateDraft.mockResolvedValue(reviewed(draft));
    apiMock.publishDraft.mockResolvedValue(marketAgentFixture());
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.type(screen.getByLabelText("Business website"), "skyhop.example");
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));

    expect(await screen.findByText("ANALYSIS COMPLETE")).toBeInTheDocument();
    expect(screen.getByText("travel.flight.book")).toBeInTheDocument();
    expect(screen.getByText("TRANSACTION")).toBeInTheDocument();
    expect(screen.getByText("READ")).toBeInTheDocument();
    expect(screen.getAllByText(/human site action required/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/✓ Executable/)).not.toBeInTheDocument();
    expect(screen.getByText("0/2 executable")).toBeInTheDocument();

    const publish = screen.getByRole("button", { name: "Publish to AgentMarket" });
    expect(publish).toBeDisabled();
    expect(screen.getByText("Confirm you reviewed the capabilities.")).toBeInTheDocument();

    await user.click(screen.getByLabelText("I reviewed these capabilities and their evidence"));
    expect(apiMock.updateDraft).toHaveBeenCalledWith("d1", { reviewed: true });
    expect(publish).toBeEnabled();
    await user.click(publish);
    expect(apiMock.publishDraft).toHaveBeenCalledWith("d1");
    expect(await screen.findByText(/Published to AgentMarket\./)).toBeInTheDocument();
  });

  it("requires the owner to set pricing before publishing, and sends it to the server", async () => {
    const draft = reviewed(draftFixture({ pricing: null }));
    apiMock.analyze.mockResolvedValue(draft);
    apiMock.updateDraft.mockResolvedValue({ ...draft, pricing: { type: "subscription", amount: 19, currency: "EUR", interval: "year", source: "business-owner" } });
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.type(screen.getByLabelText("Business website"), "skyhop.example");
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));
    expect(await screen.findByText("Set the listing's pricing.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish to AgentMarket" })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText("Pricing model"), "subscription");
    await user.type(screen.getByLabelText("Amount"), "19");
    await user.clear(screen.getByLabelText("Currency"));
    await user.type(screen.getByLabelText("Currency"), "eur");
    await user.selectOptions(screen.getByLabelText("Billing interval"), "year");
    await user.click(screen.getByRole("button", { name: "Save pricing" }));
    expect(apiMock.updateDraft).toHaveBeenCalledWith("d1", { pricing: { type: "subscription", amount: 19, currency: "EUR", interval: "year" } });
    expect(await screen.findAllByText("€19.00 / year")).not.toHaveLength(0);
    expect(screen.getByRole("button", { name: "Publish to AgentMarket" })).toBeEnabled();
  });

  it("labels demo mode and never enables publishing for it", async () => {
    apiMock.analyze.mockResolvedValue(reviewed(draftFixture({ demo: true })));
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.click(screen.getByLabelText(/Demo mode/));
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));
    expect(await screen.findByText("DEMO ANALYSIS · NOT PUBLISHABLE")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish to AgentMarket" })).toBeDisabled();
    expect(apiMock.analyze).toHaveBeenCalledWith(expect.objectContaining({ demo: true }), expect.any(Function));
  });
});

describe("Agentify: existing agentic site (CONTINUITY regression)", () => {
  beforeEach(() => {
    fake.user = ADA;
  });

  it("shows the site's own agent and offers Import, never Generate/Publish", async () => {
    const draft = existingDraftFixture();
    apiMock.analyze.mockResolvedValue(draft);
    apiMock.updateDraft.mockResolvedValue(reviewed(draft));
    apiMock.publishDraft.mockResolvedValue(importedAgentFixture());
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.type(screen.getByLabelText("Business website"), "https://toskaman.github.io/continuity-agentic-web/");
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));

    expect(await screen.findByText("EXISTING AGENTIC SITE · OPEN AGENTIC WEB")).toBeInTheDocument();
    expect(screen.getAllByText("CONTINUITY Change Coordinator").length).toBeGreaterThan(0);
    expect(screen.getByText("continuity_coordinator")).toBeInTheDocument();
    expect(screen.getByText("continuity_orchestrator")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://toskaman.github.io/continuity-agentic-web/agent-manifest.json" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://toskaman.github.io/continuity-agentic-web/continuity_coordinator" })).toBeInTheDocument();
    expect(screen.getAllByText("commit_prepared_change_package").length).toBeGreaterThan(0);
    expect(screen.getByText("effect: irreversible")).toBeInTheDocument();
    expect(screen.getByText("https://gpaschercher-sudo.github.io")).toBeInTheDocument();
    expect(screen.getByText("closed")).toBeInTheDocument();
    expect(screen.queryByText(/CONTINUITY Assistant/)).not.toBeInTheDocument();
    expect(screen.getByText("Pricing not published by provider")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Pricing" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish to AgentMarket" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review artifacts" })).not.toBeInTheDocument();

    const importBtn = screen.getByRole("button", { name: "Import to AgentMarket" });
    expect(importBtn).toBeDisabled();
    await user.click(screen.getByLabelText("I reviewed this site's published agent"));
    expect(importBtn).toBeEnabled();
    await user.click(importBtn);
    expect(apiMock.publishDraft).toHaveBeenCalledWith("d2");
    expect(await screen.findByText(/Imported to AgentMarket\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View in AgentMarket →" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import to AgentMarket" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("4 of 4 steps complete")).toBeInTheDocument();
  });

  it("shows readiness by where things run, never '1/9 executable'", async () => {
    apiMock.analyze.mockResolvedValue(existingDraftFixture());
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.type(screen.getByLabelText("Business website"), "toskaman.github.io/continuity-agentic-web/");
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));
    await screen.findByText("EXISTING AGENTIC SITE · OPEN AGENTIC WEB");
    expect(screen.queryByText(/\d+\/\d+ executable/)).not.toBeInTheDocument();
    expect(screen.getByText("✓ Remotely loadable from its original URL")).toBeInTheDocument();
    expect(screen.getByText("2 published by the provider")).toBeInTheDocument();
    expect(screen.getByText(/0 callable cross-origin · 2 run on the provider's own site/)).toBeInTheDocument();
    expect(screen.getByText(/1 · 1 actions require AgentPass\/user authorization/)).toBeInTheDocument();
    // Discover → Inspect → Verify → Import, driven by state: verified but not yet imported.
    for (const t of ["Discover", "Inspect", "Verify", "Import"]) expect(screen.getByText(new RegExp(`\\d\\. ${t}`))).toBeInTheDocument();
    expect(screen.queryByText(/Generate/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("3 of 4 steps complete")).toBeInTheDocument();
  });

  it("onboarding progress survives a refresh: the persisted draft is reloaded and steps re-derived", async () => {
    const imported = { ...reviewed(existingDraftFixture()), status: "PUBLISHED" as const, publishedAgentId: "oaw-1" };
    localStorage.setItem("lifemission.agentify.draft.u1", "d2");
    apiMock.getDraft.mockResolvedValue(imported);
    renderAt("/agentify");
    expect(await screen.findByLabelText("4 of 4 steps complete")).toBeInTheDocument();
    expect(apiMock.getDraft).toHaveBeenCalledWith("d2");
    expect(apiMock.analyze).not.toHaveBeenCalled(); // nothing regenerated
    expect(screen.getByRole("button", { name: "View in AgentMarket →" })).toBeInTheDocument();
  });

  it("a normal website keeps Analyze → Generate → Verify → Publish", async () => {
    apiMock.analyze.mockResolvedValue(draftFixture());
    const user = userEvent.setup();
    renderAt("/agentify");
    expect(screen.getByLabelText("0 of 4 steps complete")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Business website"), "skyhop.example");
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));
    await screen.findByText("ANALYSIS COMPLETE");
    for (const t of ["Analyze", "Generate", "Verify", "Publish"]) expect(screen.getByText(new RegExp(`\\d\\. ${t}`))).toBeInTheDocument();
    expect(screen.getByLabelText("3 of 4 steps complete")).toBeInTheDocument();
  });

  it("LifeMission loads an imported network from its original URL", async () => {
    const agent = importedAgentFixture();
    apiMock.discover.mockResolvedValue([
      { ...candidateFixture(), agent: { ...candidateFixture().agent, id: agent.id, name: agent.name, providerName: "CONTINUITY", type: "open-agentic-web", networkUrl: agent.networkUrl },
        capability: { ...agent.capabilities[0] },
        agentPass: { ...candidateFixture().agentPass, decision: "approval_required", reasons: ["Consent required."] } },
    ]);
    apiMock.executionPlan.mockResolvedValue({
      agentId: agent.id, name: agent.name, executionSource: "original-url", manifestUrl: agent.manifestUrl, networkUrl: agent.networkUrl, definitionUrl: "",
      networkName: "continuity_coordinator", frontMan: "continuity_orchestrator", loadable: true, runtimeUrl: agent.sourceWebsite, verificationStatus: "PARTIALLY_VERIFIED",
      freshness: { lastVerifiedAt: "", revalidated: false, changed: false, reason: "Unchanged since the last verification." }, errors: [], agentPass: null,
      consent: { required: true, origin: "https://toskaman.github.io" },
    });
    const user = userEvent.setup();
    renderAt("/mission");
    await user.clear(screen.getByLabelText("Capability id"));
    await user.type(screen.getByLabelText("Capability id"), "oaw.continuity-coordinator.network");
    await user.click(screen.getByRole("button", { name: "Discover" }));
    await user.click(await screen.findByRole("button", { name: "Load network from original URL" }));
    expect(apiMock.executionPlan).toHaveBeenCalledWith("oaw-1", "oaw.continuity-coordinator.network");
    expect(await screen.findByText(/continuity_coordinator loaded from https:\/\/toskaman\.github\.io\/continuity-agentic-web\/continuity_coordinator/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open in CONTINUITY's runtime/ })).toHaveAttribute("href", agent.sourceWebsite);
  });
});

describe("AgentMarket sources and registry badges", () => {
  beforeEach(() => {
    fake.user = ADA;
  });
  const summary = { status: "success", startedAt: "", finishedAt: "", checked: 3, new: 2, changed: 0, unchanged: 0, removed: 0, invalid: 1, error: null,
    agents: [{ agentId: "oaw-2", externalIdentity: "x", name: "Relocation Hub · alpha", network: "alpha", classification: "NEW", reason: "First seen; validated and listed." }] };

  it("real agents show ecosystem/source/verification/availability and never Demo; demo listings are unchanged", async () => {
    apiMock.listAgents.mockResolvedValue([communityAgentFixture()]);
    renderAt("/market");
    const card = (await screen.findByRole("heading", { name: "Relocation Hub · alpha" })).closest(".card") as HTMLElement;
    for (const b of ["Open Agentic Web", "Community", "Partially verified", "Available", "Pricing not published by provider"]) expect(within(card).getByText(b)).toBeInTheDocument();
    expect(within(card).queryByText(/Demo/)).not.toBeInTheDocument();
    // ONE card; paths are provenance, not a second "Imported" copy.
    expect(within(card).queryByText("Imported")).not.toBeInTheDocument();
    expect(within(card).getByText("Imported through Agentify")).toBeInTheDocument();
    expect(within(card).getByText("Discovered through source: continuity")).toBeInTheDocument();
    const registry = screen.getByRole("heading", { name: "Registry listings" }).parentElement as HTMLElement;
    expect(within(registry).queryByText(/Demo ·/)).not.toBeInTheDocument();
    const demo = screen.getByRole("heading", { name: "Demo listings" }).parentElement as HTMLElement;
    expect(within(demo).getAllByText("Demo · unverified").length).toBeGreaterThan(0);
  });

  it("adds a source: tests server-side, shows what was discovered, then imports and shows the sync summary", async () => {
    apiMock.testSource.mockResolvedValue({ reachable: true, sourceUrl: "https://hub.example/agent-manifest.json", sourceType: "oaw-manifest", sourceHash: "h", discovered: 3, valid: 2, invalid: 1, duplicateOf: null, error: null,
      agents: [{ externalIdentity: "x", agentId: "oaw-2", name: "Relocation Hub · alpha", network: "alpha", frontMan: "front", valid: true, available: true, errors: [], pricing: { type: "unspecified", source: "external" } }] });
    apiMock.addSource.mockResolvedValue({ source: {}, sync: summary });
    const user = userEvent.setup();
    renderAt("/market");
    await user.click(screen.getByRole("button", { name: "Manage sources" }));
    expect(await screen.findByText(/No sources yet/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+ Add source" }));
    await user.type(screen.getByLabelText("Source name"), "Relocation hub");
    await user.type(screen.getByLabelText("Source URL"), "https://hub.example/");
    const importBtn = screen.getByRole("button", { name: "Import / Add source" });
    expect(importBtn).toBeDisabled(); // must test first
    await user.click(screen.getByRole("button", { name: "Test source" }));
    expect(apiMock.testSource).toHaveBeenCalledWith({ sourceUrl: "https://hub.example/", sourceType: "oaw-manifest" });
    const result = await screen.findByRole("status", { name: "Source test result" });
    for (const t of ["Source reachable ✓", "Agents discovered: 3", "Valid: 2", "Invalid: 1"]) expect(within(result).getByText(t)).toBeInTheDocument();
    await user.click(importBtn);
    expect(apiMock.addSource).toHaveBeenCalledWith({ name: "Relocation hub", sourceUrl: "https://hub.example/", sourceType: "oaw-manifest" });
    const sync = await screen.findByRole("status", { name: "Sync result" });
    for (const t of ["Relocation hub sync complete", "3 agents checked", "2 new", "0 updated", "0 unchanged", "0 removed", "1 invalid"]) expect(within(sync).getByText(t)).toBeInTheDocument();
    expect(within(sync).getByText("Relocation Hub · alpha")).toBeInTheDocument();
  });

  it("NANDA: index-only test, preview, then Import compatible agents with a NANDA sync summary", async () => {
    apiMock.testSource.mockResolvedValue({
      reachable: true, sourceUrl: "https://api.nandaindex.org/", sourceType: "nanda-registry", sourceHash: "h", discovered: 144, valid: 46, invalid: 98, duplicateOf: null, error: null, agents: [],
      registry: { indexEntries: 144, totalReported: 144, pages: 1, enterpriseCatalogs: 26, directAgentCards: 9, otherSupported: 11, personalEntries: 95, unsupported: 3, rateLimit: null },
    });
    apiMock.previewSource.mockResolvedValue({ sourceType: "nanda-registry", entriesExamined: 20, entriesTotal: 144, agents: [
      { externalIdentity: "a2a:https://x/card.json", agentId: "a2a-1", name: "Sunrise Tours Booking Agent", protocols: ["a2a", "nanda"], publisher: "Sunrise Tours", nandaIdentifier: "urn:air:sunrisetours.com:agent:booking", cardUrl: "https://x/card.json", status: "compatible", available: true, executionSupported: false, reason: "A2A card validated · execution adapter not supported" },
    ] });
    apiMock.addSource.mockResolvedValue({ source: {}, sync: { ...summary, checked: 38, new: 8, unchanged: 0, invalid: 3, unsupported: 20, indexEntries: 105, resolved: 38, compatible: 15 } });
    const user = userEvent.setup();
    renderAt("/market");
    await user.click(screen.getByRole("button", { name: "Manage sources" }));
    await user.click(await screen.findByRole("button", { name: "+ Add source" }));
    await user.type(screen.getByLabelText("Source name"), "NANDA Index");
    await user.selectOptions(screen.getByLabelText("Source type"), "nanda-registry");
    await user.type(screen.getByLabelText("Source URL"), "https://api.nandaindex.org");
    await user.click(screen.getByRole("button", { name: "Test source" }));
    const t = await screen.findByRole("status", { name: "Source test result" });
    for (const x of ["NANDA reachable ✓", "Index entries discovered: 144", "Enterprise catalogs: 26", "Direct agent cards: 9", "Other supported entries: 11", "Unsupported/unresolvable: 3"]) {
      expect(within(t).getByText(x)).toBeInTheDocument();
    }
    const importBtn = screen.getByRole("button", { name: "Import compatible agents" });
    expect(importBtn).toBeDisabled(); // preview first
    await user.click(screen.getByRole("button", { name: "Preview discovered agents" }));
    const p = await screen.findByRole("status", { name: "Preview" });
    expect(within(p).getByText("Sunrise Tours Booking Agent")).toBeInTheDocument();
    expect(within(p).getByText("urn:air:sunrisetours.com:agent:booking")).toBeInTheDocument();
    expect(within(p).getByText("Adapter not supported")).toBeInTheDocument();
    await user.click(importBtn);
    const sync = await screen.findByRole("status", { name: "Sync result" });
    for (const x of ["NANDA Index sync complete", "105 index entries checked", "38 agents resolved", "15 compatible", "8 new", "20 unsupported", "3 invalid"]) expect(within(sync).getByText(x)).toBeInTheDocument();
  });

  it("an A2A agent from NANDA shows truthful protocol, registry, identity and execution status", async () => {
    apiMock.listAgents.mockResolvedValue([{
      ...communityAgentFixture(), id: "a2a-1", name: "Sunrise Tours Booking Agent", type: "a2a-agent", protocols: ["a2a", "nanda"], oaw: null,
      capabilities: [{ id: "a2a.sunrisetours-com.agent", name: "Sunrise Tours Booking Agent", description: "", mode: "action", confidence: 1, evidence: [], requiresApproval: true, executable: false, readiness: "validated", accepted: true,
        execution: { kind: "a2a-agent", network: "Sunrise Tours Booking Agent", where: "external-runtime", runtimeUrl: "https://api.sunrisetours.com/agent" } }],
      execution: { supported: false, protocol: "a2a", adapter: null, reason: "Authentication required (Bearer)." },
      executionState: { state: "ADAPTER_REQUIRED", protocol: "a2a", adapter: null, binding: null, version: null, endpoint: null, reasons: ["Authentication required (Bearer); LifeMission holds no credentials for this agent."] },
      externalCard: { protocol: "a2a", cardUrl: "https://x/card.json", endpoint: "https://api.sunrisetours.com/agent", name: "Sunrise Tours Booking Agent", description: "", version: "1.0", provider: null, skills: [], authentication: [], valid: true, errors: [], warnings: [], sha256: "s", fetchedAt: "" },
      registration: { nanda: { nandaIdentifier: "urn:air:sunrisetours.com:agent:booking", entryIdentifier: null, publisher: { identifier: "sunrisetours.com", displayName: "Sunrise Tours", identityType: "dns" }, domain: "sunrisetours.com", domainVerified: true, indexStatus: "active", catalogUrl: null, agentCardUrl: "https://x/card.json", mediaType: "application/a2a-agent-card+json" } },
    }]);
    renderAt("/market");
    const card = (await screen.findByRole("heading", { name: "Sunrise Tours Booking Agent" })).closest(".card") as HTMLElement;
    for (const x of ["A2A", "NANDA", "Community", "Partially verified", "Available", "Registered in NANDA", "urn:air:sunrisetours.com:agent:booking", "○ Adapter required · A2A"]) {
      expect(within(card).getByText(x)).toBeInTheDocument();
    }
    expect(within(card).getByText(/Sunrise Tours · dns · domain verified by NANDA/)).toBeInTheDocument();
    expect(within(card).queryByText("Open Agentic Web")).not.toBeInTheDocument();
    expect(within(card).getByText(/LifeMission holds no credentials/)).toBeInTheDocument();
    expect(within(card).queryByText(/✓ Executable/)).not.toBeInTheDocument(); // a valid card is not "executable"
    expect(within(card).queryByText(/Demo/)).not.toBeInTheDocument();
  });

  it("an EXECUTABLE_NOW A2A agent shows the live executable state", async () => {
    apiMock.listAgents.mockResolvedValue([{
      ...communityAgentFixture(), id: "a2a-2", name: "Bot Matchmaker", type: "a2a-agent", protocols: ["a2a", "nanda"], oaw: null,
      execution: { supported: true, protocol: "a2a", adapter: "a2a-jsonrpc-1.0", reason: "" },
      executionState: { state: "EXECUTABLE_NOW", protocol: "a2a", adapter: "a2a-jsonrpc", binding: "JSONRPC", version: "1.0", endpoint: "https://botmatchmaker.com/a2a", reasons: ["A2A 1.0 over JSONRPC"] },
    }]);
    renderAt("/market");
    const card = (await screen.findByRole("heading", { name: "Bot Matchmaker" })).closest(".card") as HTMLElement;
    expect(within(card).getByText("✓ Executable · A2A")).toBeInTheDocument();
  });

  it("Agent Activity shows backend execution records alongside the unchanged demo trace", async () => {
    const ev = (actor: string, summary: string, i: number) => ({ id: `e${i}`, executionId: "x1", missionId: "test-1", actor, eventType: "agent.selected", summary, agentId: "a2a-2", agentName: "Bot Matchmaker", protocol: "a2a", capabilityId: "c", status: "ok", authorizationDecision: null, endpointDomain: "botmatchmaker.com", errorCategory: null, startedAt: "", completedAt: "", latencyMs: null, at: `2026-11-29T00:00:0${i}Z` });
    apiMock.listActivity.mockResolvedValue([
      ev("LifeMission", "Requested capability: Find bots for a job", 1),
      ev("AgentMarket", "Selected Bot Matchmaker", 2),
      ev("AgentPass", "A2A action authorized (approved by you)", 3),
      ev("Bot Matchmaker", "Response received · 842 ms", 4),
    ]);
    renderAt("/activity");
    expect(await screen.findByText("Selected Bot Matchmaker")).toBeInTheDocument();
    for (const t of ["Requested capability: Find bots for a job", "A2A action authorized (approved by you)", "Response received · 842 ms"]) expect(screen.getByText(t)).toBeInTheDocument();
    expect(screen.getByText("DEMO TRACE")).toBeInTheDocument();
  });

  it("lists sources with Sync now / View agents / Disable", async () => {
    const src = { id: "src-0123456789abcdef", name: "Relocation hub", description: "", sourceType: "oaw-manifest", sourceUrl: "https://hub.example/agent-manifest.json", enabled: true, syncMode: "manual",
      createdAt: "", createdBy: "", updatedAt: "", lastSyncAt: "2026-11-28T10:00:00Z", lastSuccessfulSyncAt: "", lastSyncStatus: "success", lastSyncError: null, discoveredAgentCount: 2,
      importedAgentCount: 2, invalidAgentCount: 0, sourceHash: "h", agentIds: [], lastSyncSummary: null, ownedByYou: true };
    apiMock.listSources.mockResolvedValue([src]);
    apiMock.syncSource.mockResolvedValue({ ...summary, new: 0, unchanged: 2, invalid: 0, checked: 2 });
    apiMock.setSourceEnabled.mockResolvedValue({ ...src, enabled: false });
    const user = userEvent.setup();
    renderAt("/market");
    await user.click(screen.getByRole("button", { name: "Manage sources" }));
    const panel = await screen.findByLabelText("Agent sources");
    expect(await within(panel).findByText("Relocation hub")).toBeInTheDocument();
    for (const t of ["oaw-manifest", "https://hub.example/agent-manifest.json", "Enabled", "Healthy"]) expect(within(panel).getByText(t)).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Sync now" }));
    expect(apiMock.syncSource).toHaveBeenCalledWith(src.id);
    expect(await screen.findByText("2 unchanged")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "View agents" }));
    expect(apiMock.listAgents).toHaveBeenLastCalledWith({ sourceId: src.id });
    await user.click(within(panel).getByRole("button", { name: "Disable" }));
    expect(apiMock.setSourceEnabled).toHaveBeenCalledWith(src.id, false);
  });
});

describe("AgentMarket + LifeMission read the registry", () => {
  beforeEach(() => {
    fake.user = ADA;
  });

  it("AgentMarket lists registry agents and searches by capability", async () => {
    apiMock.listAgents.mockResolvedValue([marketAgentFixture()]);
    const user = userEvent.setup();
    renderAt("/market");
    expect(await screen.findByRole("heading", { name: "Skyhop Air Agent" })).toBeInTheDocument();
    expect(screen.getByText("$2.50 per task")).toBeInTheDocument();
    expect(screen.getByText("0/2 executable")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Search AgentMarket"), "travel.flight.search");
    await user.click(screen.getByRole("button", { name: "Discover agents" }));
    expect(apiMock.listAgents).toHaveBeenLastCalledWith({ q: "travel.flight.search" });
    expect(screen.getByText(/not in the registry/)).toBeInTheDocument();
  });

  it("LifeMission discovers agents by capability with the server's AgentPass decision", async () => {
    apiMock.discover.mockResolvedValue([candidateFixture()]);
    const user = userEvent.setup();
    renderAt("/mission");
    await user.click(screen.getByRole("button", { name: "Discover" }));
    expect(apiMock.discover).toHaveBeenCalledWith("travel.flight.search");
    expect(await screen.findByText("Skyhop Air Agent")).toBeInTheDocument();
    expect(screen.getByText("AgentPass: denied")).toBeInTheDocument();
    expect(screen.getByText(/not executable/)).toBeInTheDocument();
  });
});

describe("LifeMission Planner (one mission entry point, API mocked)", () => {
  beforeEach(() => {
    fake.user = ADA;
  });

  const candidate = (over: Record<string, unknown> = {}) => ({
    agentId: "a2a-1", agentName: "Bot Matchmaker", providerName: "Bot Matchmaker", protocol: "a2a", sources: ["a2a", "nanda"], verificationStatus: "PARTIALLY_VERIFIED",
    executionState: "EXECUTABLE_NOW", capabilityId: "a2a.botmatchmaker-com.find-bots", capabilityName: "Find bots for a job", score: 0.93,
    reason: "Its find_bots skill discovers and ranks AI agents for a job.", matchedSkills: ["Find bots for a job"],
    agentPass: { decision: "approval_required", reasons: ["Sending a task to the third-party A2A agent at botmatchmaker.com requires the user's explicit approval."] },
    pricing: "Pricing not published by provider", badges: ["a2a", "nanda", "partially-verified", "executable", "approval-required"], ...over,
  });
  const missionFixture = {
    id: "m-1", originalRequest: "Find agents that can help me discover useful AI agents for researching the web.", goal: "Discover AI agents for web research", summary: "",
    status: "AWAITING_APPROVAL", constraints: { location: null, deadline: null }, budget: null, error: null, executionStarted: false,
    planner: { provider: "anthropic", model: "claude-opus-5-5", registryAgents: 68, executableAgents: 23 }, createdAt: "", updatedAt: "",
    tasks: [{
      id: "task_1", intent: "Discover AI agents", description: "Find agents that research the web.", searchTerms: ["discover"], effect: "read", requiredCapabilities: [], optionalCapabilities: [],
      status: "approval_required", selected: candidate(), alternatives: [candidate({ agentId: "a2a-2", agentName: "Fodda Research Agent", score: 0.6, reason: "Researches companies." })],
      discovery: { matched: 30, candidatePool: 10, excluded: [{ reason: "Requires credentials LifeMission cannot provide", count: 5 }] }, note: null,
    }],
    selectedAgents: [{ agentId: "a2a-1", agentName: "Bot Matchmaker", protocol: "a2a", badges: ["a2a", "nanda", "executable", "approval-required"], taskIds: ["task_1"] }],
  };

  it("plans a mission on the Mission page and shows the plan, team, alternatives and AgentPass status without executing", async () => {
    apiMock.planMission.mockResolvedValue(missionFixture);
    const user = userEvent.setup();
    renderAt("/mission");
    await user.type(screen.getByLabelText("Mission request"), "Find agents that can help me discover useful AI agents for researching the web.");
    await user.click(screen.getByRole("button", { name: "Plan mission" }));
    expect(apiMock.planMission).toHaveBeenCalledWith("Find agents that can help me discover useful AI agents for researching the web.", expect.any(Function));
    const preview = await screen.findByLabelText("Mission plan preview");
    expect(within(preview).getByText("Discover AI agents for web research")).toBeInTheDocument();
    expect(within(preview).getByText(/No agent has been contacted/)).toBeInTheDocument();
    const t1 = within(preview).getByLabelText("Task 1");
    expect(within(t1).getAllByText("Bot Matchmaker").length).toBeGreaterThan(0);
    expect(within(t1).getByText("Requires your approval")).toBeInTheDocument();
    expect(within(t1).getByText(/Fodda Research Agent/)).toBeInTheDocument();
    expect(within(t1).getByText(/5 requires credentials lifemission cannot provide/)).toBeInTheDocument();
    expect(within(preview).getByRole("link", { name: "Inspect" })).toHaveAttribute("href", "/market?q=Bot%20Matchmaker");
    expect(apiMock.executeAgent).not.toHaveBeenCalled();
  });

  it("Home 'Build my agent team' enters the same planning workflow", async () => {
    apiMock.planMission.mockResolvedValue(missionFixture);
    const user = userEvent.setup();
    renderAt("/");
    await user.clear(screen.getByLabelText("Describe your mission"));
    await user.type(screen.getByLabelText("Describe your mission"), "Find research agents");
    await user.click(screen.getByRole("button", { name: "Build my agent team →" }));
    expect(await screen.findByLabelText("Mission plan preview")).toBeInTheDocument();
    expect(apiMock.planMission).toHaveBeenCalledWith("Find research agents", expect.any(Function));
    // The demo mission is not shown with the real mission (it stays behind an explicit toggle).
    expect(screen.queryByRole("button", { name: "Review $487" })).toBeNull();
    expect(screen.getByRole("button", { name: "View demo mission (simulated)" })).toBeInTheDocument();
  });

  it("A. Platform Home shows live AgentMarket metrics derived from the registry, not demo seed data", async () => {
    apiMock.executionReadiness.mockResolvedValue({
      counts: { EXECUTABLE_NOW: 3, ADAPTER_REQUIRED: 2, DISCOVERY_ONLY: 1, UNAVAILABLE: 1 },
      groups: {
        EXECUTABLE_NOW: [{ id: "1", name: "A", protocol: "a2a" }, { id: "2", name: "B", protocol: "open-agentic-web" }, { id: "3", name: "C", protocol: "open-agentic-web" }],
        ADAPTER_REQUIRED: [{ id: "4", name: "D", protocol: "mcp" }, { id: "5", name: "E", protocol: "a2a" }],
        DISCOVERY_ONLY: [{ id: "6", name: "F", protocol: null }],
        UNAVAILABLE: [{ id: "7", name: "G", protocol: "a2a" }],
      },
    });
    renderAt("/");
    const metrics = await screen.findByLabelText("AgentMarket metrics");
    await within(metrics).findByText("7");
    expect(metrics).toHaveTextContent("7Agents discovered");
    expect(metrics).toHaveTextContent("3Executable agents");
    expect(metrics).toHaveTextContent("3Protocols represented (A2A, Open Agentic Web, MCP)");
    expect(metrics).toHaveTextContent("2Executable Open Agentic Web networks");
    expect(screen.queryByText(/demo registry|Passports verified/)).toBeNull();
  });

  it("B. 'Start a mission' (top bar) and Home use the same planner on the same LifeMission page", async () => {
    apiMock.planMission.mockResolvedValue(missionFixture);
    const user = userEvent.setup();
    renderAt("/");
    await user.click(screen.getByRole("button", { name: "Start a mission" }));
    await user.type(await screen.findByLabelText("Mission request"), "Find research agents");
    await user.click(screen.getByRole("button", { name: "Plan mission" }));
    expect(await screen.findByLabelText("Mission plan preview")).toBeInTheDocument();
    expect(apiMock.planMission).toHaveBeenCalledWith("Find research agents", expect.any(Function));
    expect(apiMock.executeAgent).not.toHaveBeenCalled();
  });

  it("shows the planner error when no LLM is configured", async () => {
    apiMock.planMission.mockRejectedValue(new ApiError(503, "PLANNER_NOT_CONFIGURED", "The mission planner has no LLM provider configured on the server (set ANTHROPIC_API_KEY or OPENAI_API_KEY)."));
    const user = userEvent.setup();
    renderAt("/mission");
    await user.type(screen.getByLabelText("Mission request"), "Find research agents");
    await user.click(screen.getByRole("button", { name: "Plan mission" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/no LLM provider configured/);
  });
});
