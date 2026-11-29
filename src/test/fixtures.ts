import type { AgentCapability, AgentifyDraft, CheckResult, DiscoveryCandidate } from "../../shared/agentify";
import type { MarketAgent } from "../services/api/client";

const ok = (detail: string): CheckResult => ({ ok: true, state: "pass", detail });
const pending = (detail: string): CheckResult => ({ ok: false, state: "pending", detail });

export const capability = (id: string, name: string, mode: AgentCapability["mode"], accepted = true): AgentCapability => ({
  id, name, description: name, mode, confidence: 0.94, accepted, executable: false, readiness: "validated",
  requiresApproval: mode !== "read", evidence: [{ type: "form", text: "Search flights form", source: "/" }],
});

export function draftFixture(over: Partial<AgentifyDraft> = {}): AgentifyDraft {
  const caps = [capability("travel.flight.search", "Flight search", "read"), capability("travel.flight.book", "Book flight", "transaction")];
  return {
    id: "d1", ownerUid: "", demo: false, status: "VALIDATED", businessName: "Skyhop Air", businessDescription: "",
    website: {
      inputUrl: "skyhop.example", normalizedUrl: "https://skyhop.example/", finalUrl: "https://www.skyhop.example/", reachable: true, https: true,
      httpStatus: 200, redirects: [], title: "Skyhop Air", description: "",
      evidence: { fetched: true, contentType: "text/html", bytes: 1000, pagesAnalyzed: ["/"], fetchedAt: "2026-11-28T00:00:00Z" },
    },
    page: { businessName: "Skyhop Air", pageTitle: "Skyhop Air", description: "", headings: [], navigation: [], buttons: [], links: [], forms: [], structuredData: [], textSample: "", publishesAgentManifest: false },
    integrationLevel: "companion",
    capabilities: caps,
    reviewedAt: null,
    pricing: { type: "per-task", amount: 2.5, currency: "USD", source: "business-owner" },
    definition: {
      schemaVersion: "1.0",
      agent: { id: "agf-1", name: "Skyhop Air Agent", provider: { name: "Skyhop Air", website: "https://www.skyhop.example" }, type: "agentified", integrationLevel: "companion", status: "VALIDATED" },
      source: { url: "https://skyhop.example/", finalUrl: "https://www.skyhop.example/", verifiedReachable: true, analyzedAt: "" },
      capabilities: [],
      network: { url: "http://localhost:5173/oaw/agf-1/skyhop_air", name: "skyhop_air", frontMan: "skyhop_air_assistant" },
      verification: { websiteReachable: true, manifestValid: true, networkValid: true, executionVerified: false, domainOwnershipVerified: false },
    },
    artifacts: { networkName: "skyhop_air", frontMan: "skyhop_air_assistant", manifest: { networks: [] }, network: { tools: [] }, links: { version: 1 } },
    checks: {
      website: ok("Reachable · HTTP 200 · HTTPS"),
      capabilities: ok("2 detected · 2 accepted"),
      reviewed: pending("Review and confirm the capabilities"),
      definition: ok("Generated"),
      oawNetwork: ok("Valid (official runtime validator)"),
      oawManifest: ok("Valid"),
      agentPassRecord: ok("Record abc · partially verified"),
      networkLoad: pending("Not tested"),
      execution: { ok: false, state: "na", detail: "Not tested — 0/2 executable (no approved integration)" },
      domainOwnership: pending("Not verified"),
    },
    verificationId: "v1",
    verificationStatus: "PARTIALLY_VERIFIED",
    publishedAgentId: null,
    createdAt: "",
    updatedAt: "",
    ...over,
  };
}

export const reviewed = (d: AgentifyDraft): AgentifyDraft => ({ ...d, reviewedAt: "now", checks: { ...d.checks, reviewed: ok("Reviewed by you") } });

export function marketAgentFixture(): MarketAgent {
  const caps = [capability("travel.flight.search", "Flight search", "read"), capability("travel.flight.book", "Book flight", "transaction")];
  return {
    id: "agf-1", ownerUid: "", ownedByYou: true, businessId: null, draftId: "d1", name: "Skyhop Air Agent", description: "", providerName: "Skyhop Air",
    sourceWebsite: "https://www.skyhop.example", type: "agentified", integrationLevel: "companion", capabilities: caps, capabilityIds: caps.map((c) => c.id),
    manifestUrl: "http://localhost:5173/oaw/agf-1/agent-manifest.json", networkUrl: "http://localhost:5173/oaw/agf-1/skyhop_air", status: "PUBLISHED",
    verificationStatus: "PARTIALLY_VERIFIED", verificationId: "v1",
    verification: { websiteReachable: true, manifestValid: true, networkValid: true, executionVerified: false, domainOwnershipVerified: false },
    executionReadiness: { executable: 0, total: 2 }, createdAt: "", updatedAt: "", publishedAt: "",
    pricing: { type: "per-task", amount: 2.5, currency: "USD", source: "business-owner" },
  };
}

export const candidateFixture = (): DiscoveryCandidate => ({
  agent: { id: "agf-1", name: "Skyhop Air Agent", providerName: "Skyhop Air", sourceWebsite: "https://www.skyhop.example", type: "agentified", integrationLevel: "companion", verificationStatus: "PARTIALLY_VERIFIED", networkUrl: "", manifestUrl: "" },
  capability: { id: "travel.flight.search", name: "Flight search", mode: "read", requiresApproval: false, executable: false, readiness: "validated", confidence: 0.94 },
  agentPass: { decision: "denied", reasons: ["Flight search is detected but not executable: no approved integration (API, MCP or site action) exists."], agentId: "agf-1", capabilityId: "travel.flight.search", mode: "read", requiresApproval: false, requiresMandate: false },
});

const BASE = "https://toskaman.github.io/continuity-agentic-web/";
const siteAction = (name: string, effect: "read" | "write" | "irreversible", mode: AgentCapability["mode"]): AgentCapability => ({
  ...capability(`oaw.continuity-coordinator.${name.replace(/_/g, "-")}`, name, mode),
  execution: { kind: "oaw-site-action", network: "continuity_coordinator", tool: name, effect, where: "provider-page", runtimeUrl: BASE },
});

/** Existing agentic site (CONTINUITY) as the backend returns it: nothing generated. */
export function existingDraftFixture(): AgentifyDraft {
  const d = draftFixture({ id: "d2", businessName: "CONTINUITY Change Coordinator", integrationLevel: "native-agentic", definition: null, artifacts: null, pricing: { type: "unspecified", source: "external" } });
  d.resultType = "existing-agentic-site";
  d.capabilities = [
    { ...capability("oaw.continuity-coordinator.network", "continuity_coordinator network (front man continuity_orchestrator)", "action"), executable: true, readiness: "executable",
      execution: { kind: "oaw-peer-network", network: "continuity_coordinator", where: "peer-runtime", runtimeUrl: BASE } },
    siteAction("get_mission_state", "read", "read"),
    siteAction("commit_prepared_change_package", "irreversible", "transaction"),
  ];
  d.checks = { ...d.checks, definition: { ok: false, state: "na", detail: "Not generated — the site publishes its own agent" }, execution: ok("Self-contained runtime"), networkLoad: ok("Loads like a peer from its original URL") };
  d.existing = {
    manifestUrl: `${BASE}agent-manifest.json`, manifestSha256: "a", siteBase: BASE, brand: "CONTINUITY Change Coordinator", manifestValid: true, manifestErrors: [], warnings: [], manifestCors: "*",
    networks: [{
      name: "continuity_coordinator", frontMan: "continuity_orchestrator", description: "Coordinate multi-provider schedule changes.", tags: [], sampleQueries: [],
      peerUrl: `${BASE}continuity_coordinator`, definitionUrl: `${BASE}continuity_coordinator.network.json`, definitionFetched: true, definitionSha256: "b", model: "alibaba/qwen-3.5-35b-a3b",
      agents: [{ name: "continuity_orchestrator", description: "" }, { name: "peer_network_specialist", description: "" }],
      externalPeers: [{ ref: "https://gpaschercher-sudo.github.io/moveco-agentic-peer/moveco_dispatch", label: "MoveCo Express", origin: "https://gpaschercher-sudo.github.io", allowedByPolicy: true }],
      mcpServers: [], frontManMatches: true, valid: true, errors: [], warnings: [],
    }],
    llmRouter: { baseUrl: "https://api.otari.ai/api/v1", byokRouter: "https://api.otari.ai/api/v1", mock: false },
    allowedPeers: ["https://gpaschercher-sudo.github.io"], peerPolicy: { mode: "closed", denyOrigins: [], note: "" },
    agentMcp: { protocol: "nsdeploy-agent-mcp/v1", available: false, reason: "This is a static browser-executed coordinator bundle.", url: null },
    linking: { protocol: "nsdeploy-link/v1", exports: ["continuity_coordinator"], imports: 0 },
    deployment: { mode: "static", self_contained_runtime: true, direct_byok: true },
    actions: { moduleUrl: `${BASE}site-actions.js`, moduleFetched: true, moduleSha256: "x", bridgeUrl: `${BASE}bridge/action-bridge.html`, bridgeReachable: true, bridgeSharedActions: [], tools: [] },
    links: { url: `${BASE}links.json`, fetched: true, valid: true },
    runtime: { executable: true, selfContained: true, reasons: ["Manifest and every network validate."] },
    fetchedAt: "",
  };
  return d;
}

export const importedAgentFixture = (): MarketAgent => ({
  ...marketAgentFixture(), id: "oaw-1", pricing: { type: "unspecified", source: "external" }, name: "CONTINUITY Change Coordinator", providerName: "CONTINUITY Change Coordinator", type: "open-agentic-web",
  integrationLevel: "native-agentic", sourceWebsite: BASE, manifestUrl: `${BASE}agent-manifest.json`, networkUrl: `${BASE}continuity_coordinator`,
  capabilities: existingDraftFixture().capabilities, capabilityIds: existingDraftFixture().capabilities.map((c) => c.id), source: "external",
  oaw: {
    source: "external", providerWebsite: BASE, manifestUrl: `${BASE}agent-manifest.json`, networkUrl: `${BASE}continuity_coordinator`,
    definitionUrl: `${BASE}continuity_coordinator.network.json`, networkName: "continuity_coordinator", frontMan: "continuity_orchestrator",
    siteActions: [], peerPolicy: { mode: "closed", denyOrigins: [], note: "" }, allowedPeers: ["https://gpaschercher-sudo.github.io"], externalPeers: [],
    runtime: { executable: true, selfContained: true, reasons: [] }, deployment: { mode: "static", self_contained_runtime: true }, llmRouter: null,
    agentMcp: { protocol: "nsdeploy-agent-mcp/v1", available: false, reason: null, url: null },
    readiness: { peerNetworkLoadable: true, siteActions: 8, remoteSiteActions: 0, transactions: 1, requireAgentPass: 5 },
    networkLoad: { ok: true, detail: "Loads like a peer", errors: [], testedAt: "" }, lastVerifiedAt: "", importedAt: "", importedBy: "",
    provenance: { specProfile: "", validator: "", manifestSha256: "a", definitionSha256: "b", actionModuleSha256: null, fetchedAt: "" },
  },
});

/** A real registry agent ingested by source sync: available + partially verified. */
export const communityAgentFixture = (): MarketAgent => ({
  ...importedAgentFixture(),
  id: "oaw-2",
  name: "Relocation Hub · alpha",
  availability: { status: "available", checkedAt: "", checkType: "oaw-network-load", networkLoadPassed: true, websiteReachable: true, reason: "Network loaded." },
  sourceStatus: "active",
  provenance: {
    manifestUrl: "https://hub.example/agent-manifest.json", networkUrl: "https://hub.example/alpha", externalIdentity: "oaw:https://hub.example/agent-manifest.json#alpha@front",
    contentHashes: { manifest: "a", definition: "b", actionModule: null }, firstSeenAt: "", lastSeenAt: "", lastVerifiedAt: "", lastChangedAt: "",
  },
  externalIdentityKey: "oaw:https://hub.example/agent-manifest.json#alpha@front",
  registrySources: [
    { type: "agentify-import", sourceId: null, sourceName: null, sourceType: null, sourceUrl: null, status: "active", firstSeenAt: "", lastSeenAt: "", removedAt: null, addedBy: "" },
    { type: "agent-source", sourceId: "src-0123456789abcdef", sourceName: "continuity", sourceType: "oaw-manifest", sourceUrl: "https://hub.example/agent-manifest.json", status: "active", firstSeenAt: "", lastSeenAt: "", removedAt: null, addedBy: "" },
  ],
  registrySourceIds: ["src-0123456789abcdef"],
});
