/**
 * Types shared by the Express backend and the React app.
 * The backend is the only writer of these records; the browser only displays them.
 */

export type CapabilityMode = "read" | "action" | "transaction";

export type EvidenceType =
  | "form"
  | "button"
  | "link"
  | "navigation"
  | "heading"
  | "structured-data"
  | "meta"
  | "text"
  | "description"; // the business owner's own description (weakest evidence)

export interface CapabilityEvidence {
  type: EvidenceType;
  text: string;
  /** Page path the evidence was found on, e.g. "/" or "/book". */
  source?: string;
}

export type ExecutionReadiness = "detected" | "generated" | "validated" | "executable";

export interface AgentCapability {
  /** Normalized semantic id, e.g. "travel.flight.search". Never derived from the domain. */
  id: string;
  name: string;
  description: string;
  mode: CapabilityMode;
  /** 0..1, derived from the strength and number of evidence items. */
  confidence: number;
  evidence: CapabilityEvidence[];
  /** True for every action/transaction: AgentPass must authorize before execution. */
  requiresApproval: boolean;
  /** Only true when an approved integration (API, MCP, OAW site action) exists. */
  executable: boolean;
  readiness: ExecutionReadiness;
  /** Set by the business user during review. Only accepted capabilities are published. */
  accepted: boolean;
  /** Present for capabilities imported from a site's own Open Agentic Web artifacts. */
  execution?: CapabilityExecution;
}

/** How an imported capability runs. LifeMission never re-hosts or re-implements it. */
export interface CapabilityExecution {
  /** "oaw-peer-network": the published network, loaded from its original URL.
   *  "oaw-site-action": a site-registered action from the manifest's `actions`. */
  kind: "oaw-peer-network" | "oaw-site-action" | "a2a-agent" | "mcp-server";
  network: string;
  /** Site action name (oaw-site-action only). */
  tool?: string;
  /** Effect as declared by the site's action module ("unknown" when it could not be read). */
  effect?: "read" | "write" | "irreversible" | "unknown";
  /** "provider-page": local-only, runs only in the provider's own page.
   *  "peer-bridge": the site's action bridge shares it with other origins.
   *  "peer-runtime": the network itself, loadable by any conforming OAW runtime. */
  where: "provider-page" | "peer-bridge" | "peer-runtime" | "external-runtime";
  /** The provider's own runtime page (site base) where a visitor can run it. */
  runtimeUrl: string;
}

export type IntegrationLevel = "native-agentic" | "api-connected" | "agentified" | "companion";

export type AgentLifecycleStatus =
  | "DRAFT"
  | "ANALYZED"
  | "GENERATED"
  | "VALIDATED"
  | "PUBLISHED"
  | "UNREACHABLE"
  | "DISABLED";

export type VerificationStatus = "UNVERIFIED" | "PARTIALLY_VERIFIED" | "VERIFIED" | "FAILED";

export interface WebsiteEvidence {
  inputUrl: string;
  normalizedUrl: string;
  finalUrl: string;
  reachable: boolean;
  https: boolean;
  httpStatus: number;
  redirects: string[];
  title: string;
  description: string;
  evidence: {
    fetched: boolean;
    contentType: string;
    bytes: number;
    pagesAnalyzed: string[];
    fetchedAt: string;
  };
}

export interface PageEvidence {
  businessName: string;
  pageTitle: string;
  description: string;
  headings: string[];
  navigation: string[];
  buttons: string[];
  links: { text: string; path: string }[];
  forms: {
    source: string;
    action: string;
    method: string;
    fields: string[];
    submit: string;
  }[];
  structuredData: { type: string; name?: string }[];
  /** Short excerpt of visible text, for display only. */
  textSample: string;
  /** A published OAW agent-manifest.json was found at the site origin. */
  publishesAgentManifest: boolean;
}

export interface CheckResult {
  ok: boolean;
  /** "pending" = not yet run; "na" = not applicable. */
  state: "pass" | "fail" | "pending" | "na";
  detail: string;
  errors?: string[];
}

/** Result of probing a website for its own, already-published OAW artifacts. */
export type AnalysisResultType = "existing-agentic-site" | "non-agentic-site";

export interface ExistingSiteTool {
  name: string;
  description: string;
  effect: "read" | "write" | "irreversible" | "unknown";
  mode: CapabilityMode;
  /** Listed in manifest.actions.agentTools. */
  listedInManifest: boolean;
  /** Found as an actions.register({...}) entry in the action module (read as text, never executed). */
  declaredInModule: boolean;
  /** Shared with other origins by the site's action bridge. */
  sharedWithPeers: boolean;
}

export interface ExistingNetwork {
  name: string;
  frontMan: string;
  description: string;
  tags: string[];
  sampleQueries: string[];
  /** Spec §3.2 external-network URL: <site base><network name>. */
  peerUrl: string;
  /** The manifest's `hocon`, resolved against the site base. */
  definitionUrl: string;
  definitionFetched: boolean;
  /** sha256 of the network definition bytes as fetched. */
  definitionSha256: string | null;
  model: string | null;
  agents: { name: string; description: string }[];
  /** External (peer) agents the network references, with origin-policy result. */
  externalPeers: { ref: string; label: string | null; origin: string | null; allowedByPolicy: boolean }[];
  mcpServers: string[];
  frontManMatches: boolean;
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface ExistingAgenticSite {
  manifestUrl: string;
  /** sha256 of the manifest bytes as fetched (provenance / change detection). */
  manifestSha256: string;
  siteBase: string;
  brand: string;
  manifestValid: boolean;
  manifestErrors: string[];
  warnings: string[];
  /** Access-Control-Allow-Origin observed on the manifest (informational). */
  manifestCors: string | null;
  networks: ExistingNetwork[];
  llmRouter: { baseUrl: string | null; byokRouter: string | null; mock: boolean | null } | null;
  allowedPeers: string[];
  peerPolicy: { mode: string; denyOrigins: string[]; note: string } | null;
  agentMcp: { protocol: string | null; available: boolean | null; reason: string | null; url: string | null } | null;
  linking: { protocol: string | null; exports: string[]; imports: number } | null;
  deployment: Record<string, string | boolean | number | null> | null;
  actions: {
    moduleUrl: string | null;
    moduleFetched: boolean;
    moduleSha256: string | null;
    bridgeUrl: string | null;
    bridgeReachable: boolean;
    /** Action names the bridge shares with other sites (empty = none shared). */
    bridgeSharedActions: string[];
    tools: ExistingSiteTool[];
  } | null;
  links: { url: string; fetched: boolean; valid: boolean };
  /** Whether a conforming OAW runtime can load and run the network, with reasons. */
  runtime: { executable: boolean; selfContained: boolean; reasons: string[] };
  fetchedAt: string;
}

export interface DraftChecks {
  website: CheckResult;
  capabilities: CheckResult;
  reviewed: CheckResult;
  definition: CheckResult;
  oawNetwork: CheckResult;
  oawManifest: CheckResult;
  agentPassRecord: CheckResult;
  networkLoad: CheckResult;
  execution: CheckResult;
  domainOwnership: CheckResult;
}

export interface OawArtifacts {
  networkName: string;
  frontMan: string;
  manifest: Record<string, unknown>;
  network: Record<string, unknown>;
  links: Record<string, unknown>;
}

/** LifeMission's internal agent definition (not a public standard). */
export interface InternalAgentDefinition {
  schemaVersion: "1.0";
  agent: {
    id: string;
    name: string;
    provider: { name: string; website: string };
    type: "agentified";
    integrationLevel: IntegrationLevel;
    status: AgentLifecycleStatus;
  };
  source: { url: string; finalUrl: string; verifiedReachable: boolean; analyzedAt: string };
  capabilities: Pick<AgentCapability, "id" | "name" | "mode" | "requiresApproval" | "executable" | "confidence" | "readiness">[];
  network: { url: string | null; name: string; frontMan: string };
  verification: {
    websiteReachable: boolean;
    manifestValid: boolean;
    networkValid: boolean;
    executionVerified: boolean;
    domainOwnershipVerified: boolean;
  };
}

export interface AgentifyDraft {
  id: string;
  ownerUid: string;
  demo: boolean;
  /** "existing-agentic-site": the site already publishes OAW artifacts; nothing is generated. */
  resultType?: AnalysisResultType;
  existing?: ExistingAgenticSite | null;
  status: AgentLifecycleStatus;
  businessName: string;
  businessDescription: string;
  website: WebsiteEvidence;
  page: PageEvidence;
  integrationLevel: IntegrationLevel;
  capabilities: AgentCapability[];
  reviewedAt: string | null;
  /** Set by the business owner (companions) or fixed to unspecified/external (imports). */
  pricing?: AgentPricing | null;
  definition: InternalAgentDefinition | null;
  artifacts: OawArtifacts | null;
  checks: DraftChecks;
  verificationId: string | null;
  verificationStatus: VerificationStatus;
  publishedAgentId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** How an AgentMarket listing is priced, and who stated it. Never inferred by LifeMission. */
export type AgentPricing =
  | { type: "free"; source: "publisher" | "platform" }
  | { type: "per-task"; amount: number; currency: string; source: "publisher" | "business-owner" }
  | { type: "subscription"; amount: number; currency: string; interval: "month" | "year"; source: "publisher" | "business-owner" }
  | { type: "quote-required"; source: "publisher" | "business-owner" }
  | { type: "unspecified"; source: "external" };

/** Imported external agents: the OAW spec has no pricing field, so the price is unknown. */
export const EXTERNAL_UNSPECIFIED_PRICING: AgentPricing = { type: "unspecified", source: "external" };

const money = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
};

export function pricingLabel(p: AgentPricing | null | undefined): string {
  if (!p) return "Pricing not set";
  switch (p.type) {
    case "free":
      return "Free";
    case "per-task":
      return `${money(p.amount, p.currency)} per task`;
    case "subscription":
      return `${money(p.amount, p.currency)} / ${p.interval}`;
    case "quote-required":
      return "Quote required";
    case "unspecified":
      return "Pricing not published by provider";
  }
}

export type AvailabilityStatus = "available" | "unavailable" | "unknown";

/** "Available" only when the latest applicable reachability/load check passed. Not verification. */
export interface AgentAvailability {
  status: AvailabilityStatus;
  checkedAt: string | null;
  /** "agent-card-fetch": the published agent/server card was fetched and parsed (runtime not invoked). */
  checkType: "oaw-network-load" | "agent-card-fetch" | "artifact-validation" | "none";
  networkLoadPassed: boolean | null;
  websiteReachable: boolean | null;
  reason: string;
}

export type RegistrySourceStatus = "active" | "removed" | "invalid";

/**
 * One discovery/import path for a registry agent. An agent may have several (e.g. an Agentify
 * import AND an agent source); it is still ONE registry document. Paths are not identity.
 */
export interface RegistrySourceMembership {
  type: "agentify-import" | "agent-source";
  /** agentSources id for "agent-source"; null for "agentify-import". */
  sourceId: string | null;
  sourceName: string | null;
  sourceType: string | null;
  sourceUrl: string | null;
  status: "active" | "removed";
  firstSeenAt: string;
  lastSeenAt: string;
  removedAt: string | null;
  /** uid that created the path (server only; blanked for browsers). */
  addedBy: string;
  /** NANDA Index paths only: the registry evidence for this path, preserved exactly. */
  nanda?: NandaPathInfo | null;
}

/** How a NANDA index entry led to this agent. Identifiers/URNs are preserved exactly. */
export interface NandaPathInfo {
  /** The NANDA index entry identifier (URN), e.g. urn:air:travel26.net:catalog:root. */
  nandaIdentifier: string;
  /** The agent's own identifier inside a publisher catalog, when reached through one. */
  entryIdentifier: string | null;
  publisher: { identifier: string; displayName: string; identityType: string } | null;
  /** NANDA's own identity evidence (not LifeMission verification). */
  domain: string | null;
  domainVerified: boolean | null;
  indexStatus: string | null;
  catalogUrl: string | null;
  agentCardUrl: string | null;
  mediaType: string;
}

export type AgentProtocol = "open-agentic-web" | "a2a" | "mcp" | "nanda";

/** Whether LifeMission can execute an agent right now. Registration, availability or a valid card alone are not enough. */
export type ExecutionReadinessState = "EXECUTABLE_NOW" | "ADAPTER_REQUIRED" | "DISCOVERY_ONLY" | "UNAVAILABLE";

export interface ExecutionReadinessInfo {
  state: ExecutionReadinessState;
  protocol: AgentProtocol | null;
  adapter: string | null;
  /** Selected binding/version/endpoint when executable (A2A). */
  binding: string | null;
  version: string | null;
  endpoint: string | null;
  reasons: string[];
}

/** A published A2A agent card or MCP server card, as fetched (metadata only; never invoked). */
export interface ExternalCardRecord {
  protocol: "a2a" | "mcp";
  cardUrl: string;
  /** Runtime endpoint the card declares (A2A url / MCP transport url). */
  endpoint: string | null;
  name: string;
  description: string;
  version: string | null;
  provider: { organization: string | null; url: string | null } | null;
  skills: { id: string; name: string; description: string }[];
  authentication: string[];
  /** A2A: every advertised interface (binding + version), as published. */
  interfaces?: { url: string; binding: string; version: string | null }[];
  /** A2A: card-level protocolVersion, as published. */
  protocolVersion?: string | null;
  /** True when the card REQUIRES credentials (security / securityRequirements / non-"none" schemes). */
  authRequired?: boolean;
  inputModes?: string[];
  /** Reachability of the declared endpoint (HTTP response of any status = reachable). Never invokes it. */
  endpointCheck?: { reachable: boolean; httpStatus: number | null; checkedAt: string; error: string | null } | null;
  valid: boolean;
  errors: string[];
  warnings: string[];
  sha256: string;
  fetchedAt: string;
}

/** Whether LifeMission can invoke this agent's runtime protocol today. Independent of verification/availability. */
export interface ExecutionSupport {
  supported: boolean;
  protocol: AgentProtocol;
  adapter: string | null;
  reason: string;
}

export interface RegistryProvenance {
  manifestUrl: string;
  networkUrl: string;
  /** Canonical protocol identity: oaw:<canonical manifest URL>#<network>@<front_man>. */
  externalIdentity: string;
  contentHashes: { manifest: string; definition: string | null; actionModule: string | null };
  firstSeenAt: string;
  lastSeenAt: string;
  lastVerifiedAt: string;
  lastChangedAt: string;
}

export type AgentSourceType = "agentified" | "open-agentic-web" | "a2a-agent" | "mcp-server";

/** Registry record in Firestore `agents/{agentId}`, as served to the browser. */
export interface RegistryAgent {
  id: string;
  ownerUid: string;
  businessId: string | null;
  draftId: string;
  name: string;
  description: string;
  providerName: string;
  sourceWebsite: string;
  /** "agentified": LifeMission generated a companion. "open-agentic-web": imported from the site's own artifacts. */
  type: AgentSourceType;
  integrationLevel: IntegrationLevel;
  capabilities: AgentCapability[];
  /** Optional only for records written before pricing existed. */
  pricing?: AgentPricing;
  /** Denormalized for Firestore array-contains queries. */
  capabilityIds: string[];
  /** "lifemission": generated by Agentify. "external": imported; the publisher's URLs are the source of truth. */
  source?: "lifemission" | "external";
  /** For imports these are the publisher's ORIGINAL URLs; LifeMission does not copy or re-host them. */
  manifestUrl: string;
  networkUrl: string;
  /** Imported Open Agentic Web agents only: normalized execution metadata (no copied network definition). */
  oaw?: OawRegistryRecord | null;
  /** Reachability/load evidence. Independent of verification. Missing on legacy records = unknown. */
  availability?: AgentAvailability;
  /** Whether the ingesting source still lists this agent. Missing on legacy records = active. */
  sourceStatus?: RegistrySourceStatus;
  /** Where an external agent came from. The external source stays authoritative. */
  provenance?: RegistryProvenance | null;
  /** Canonical external identity (oaw:<manifest>#<network>@<front_man>); the document id is derived from it. */
  externalIdentityKey?: string;
  /** Every discovery/import path for this ONE agent. */
  registrySources?: RegistrySourceMembership[];
  /** agentSources ids in registrySources (Firestore array-contains for "View agents"). */
  registrySourceIds?: string[];
  /** Protocols/ecosystems supported by evidence, e.g. ["a2a", "nanda"] or ["open-agentic-web", "nanda"]. */
  protocols?: AgentProtocol[];
  /** A2A/MCP agents: the published card (metadata). OAW agents use `oaw` instead. */
  externalCard?: ExternalCardRecord | null;
  /** Missing on older records = supported (OAW). */
  execution?: ExecutionSupport;
  /** Registry registrations (e.g. NANDA). Registration is NOT LifeMission verification. */
  registration?: { nanda?: NandaPathInfo | null } | null;
  status: AgentLifecycleStatus;
  verificationStatus: VerificationStatus;
  verificationId: string;
  verification: InternalAgentDefinition["verification"];
  executionReadiness: { executable: number; total: number };
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

/** Execution readiness of an Open Agentic Web agent, split by where things actually run. */
export interface OawReadiness {
  /** The published network can be loaded remotely from its original URL by an OAW runtime. */
  peerNetworkLoadable: boolean;
  /** Site actions the provider publishes (manifest actions). */
  siteActions: number;
  /** Site actions directly callable cross-origin (shared by the site's action bridge). */
  remoteSiteActions: number;
  /** Site actions that commit/irreversibly change something (mode "transaction"). */
  transactions: number;
  /** Site actions that need AgentPass / user authorization (mode action or transaction). */
  requireAgentPass: number;
}

export function oawReadiness(capabilities: AgentCapability[]): OawReadiness {
  const actions = capabilities.filter((c) => c.execution?.kind === "oaw-site-action");
  return {
    peerNetworkLoadable: capabilities.some((c) => c.execution?.kind === "oaw-peer-network" && c.executable),
    siteActions: actions.length,
    remoteSiteActions: actions.filter((c) => c.executable && c.execution?.where === "peer-bridge").length,
    transactions: actions.filter((c) => c.mode === "transaction").length,
    requireAgentPass: actions.filter((c) => c.requiresApproval).length,
  };
}

export interface OawSiteActionRecord {
  name: string;
  capabilityId: string;
  description: string;
  effect: ExistingSiteTool["effect"];
  mode: CapabilityMode;
  requiresAgentPass: boolean;
  /** "provider-page" = runs only on the provider's own site; "peer-bridge" = callable cross-origin. */
  where: "provider-page" | "peer-bridge";
}

/**
 * Normalized registry contract for an imported external OAW agent, stored in `agents/{id}.oaw`.
 * The ORIGINAL manifest/network URLs are the execution source of truth; the hashes only detect change.
 */
export interface OawRegistryRecord {
  source: "external";
  providerWebsite: string;
  manifestUrl: string;
  networkUrl: string;
  definitionUrl: string;
  networkName: string;
  frontMan: string;
  siteActions: OawSiteActionRecord[];
  peerPolicy: { mode: string; denyOrigins: string[]; note: string } | null;
  allowedPeers: string[];
  externalPeers: { ref: string; label: string | null; origin: string | null; allowedByPolicy: boolean }[];
  runtime: { executable: boolean; selfContained: boolean; reasons: string[] };
  deployment: Record<string, string | boolean | number | null> | null;
  llmRouter: { baseUrl: string | null; byokRouter: string | null; mock: boolean | null } | null;
  agentMcp: { protocol: string | null; available: boolean | null; reason: string | null; url: string | null } | null;
  readiness: OawReadiness;
  networkLoad: { ok: boolean; detail: string; errors: string[]; testedAt: string };
  lastVerifiedAt: string;
  importedAt: string;
  importedBy: string;
  provenance: {
    specProfile: string;
    validator: string;
    manifestSha256: string;
    definitionSha256: string | null;
    actionModuleSha256: string | null;
    fetchedAt: string;
  };
}

/** What LifeMission needs to invoke an imported agent: always the original remote network. */
export interface OawExecutionPlan {
  agentId: string;
  name: string;
  executionSource: "original-url";
  manifestUrl: string;
  networkUrl: string;
  definitionUrl: string | null;
  networkName: string;
  frontMan: string | null;
  loadable: boolean;
  runtimeUrl: string;
  verificationStatus: VerificationStatus;
  freshness: { lastVerifiedAt: string; revalidated: boolean; changed: boolean; reason: string };
  errors: string[];
  agentPass: AgentPassEvaluation | null;
  consent: { required: boolean; origin: string };
}

export type AgentPassDecision = "allowed" | "approval_required" | "denied";

export interface AgentPassEvaluation {
  decision: AgentPassDecision;
  reasons: string[];
  agentId: string;
  capabilityId: string;
  mode: CapabilityMode | null;
  requiresApproval: boolean;
  requiresMandate: boolean;
}

export interface DiscoveryCandidate {
  agent: Pick<RegistryAgent, "id" | "name" | "providerName" | "sourceWebsite" | "type" | "integrationLevel" | "verificationStatus" | "networkUrl" | "manifestUrl">;
  capability: Pick<AgentCapability, "id" | "name" | "mode" | "requiresApproval" | "executable" | "readiness" | "confidence" | "execution">;
  agentPass: AgentPassEvaluation;
}

/** Streamed (NDJSON) progress from POST /api/agentify/analyze. */
export type AnalyzeStage = "VERIFYING_WEBSITE" | "PROBING_AGENTIC_ARTIFACTS" | "ANALYZING_WEBSITE" | "DISCOVERING_CAPABILITIES" | "GENERATING_AGENT" | "VALIDATING_NETWORK";

export type AnalyzeStreamEvent =
  | { type: "stage"; stage: AnalyzeStage }
  | { type: "result"; draft: AgentifyDraft }
  | { type: "error"; code: AgentifyErrorCode; message: string };

export type AgentifyErrorCode =
  | "INVALID_URL"
  | "UNSUPPORTED_SCHEME"
  | "BLOCKED_ADDRESS"
  | "DNS_FAILED"
  | "TIMEOUT"
  | "UNREACHABLE"
  | "HTTP_ERROR"
  | "TOO_MANY_REDIRECTS"
  | "TOO_LARGE"
  | "NOT_HTML"
  | "NO_CAPABILITIES";

/** Live re-resolution of a published network from its original URL (spec §3.2). */
export interface PeerResolution {
  ok: boolean;
  peerUrl: string;
  manifestUrl: string;
  definitionUrl: string | null;
  network: string;
  frontMan: string | null;
  agents: string[];
  errors: string[];
  runtimeUrl: string;
  resolvedAt: string;
  manifestSha256: string | null;
  definitionSha256: string | null;
}

// ---------------------------------------------------------------------------------------------
// Execution (router → protocol adapters) and Agent Activity
// ---------------------------------------------------------------------------------------------

export type ExecutionErrorCategory =
  | "not_executable"
  | "agentpass_denied"
  | "approval_required"
  | "unsupported_version"
  | "endpoint_unavailable"
  | "authentication_required"
  | "network_restriction"
  | "malformed_card"
  | "incompatible_request"
  | "remote_error"
  | "timeout"
  | "protocol_error"
  | "input_required"
  | "other";

/** Failure categories of the browser OAW runtime path (src/oaw/lifemissionOaw.ts). */
export type OawErrorCategory =
  | "agentpass_denied"
  | "approval_required"
  | "peer_not_allowed"
  | "consent_declined"
  | "network_unreachable"
  | "validation_failed"
  | "peer_runtime_error"
  | "budget_skipped"
  | "model_unavailable"
  | "invalid_request";

/** OAW browser-runtime activity event types (executionId "oaw-<id>"; written via POST /api/activity/oaw). */
export const OAW_ACTIVITY_TYPES = [
  "oaw.runtime.initialized",
  "oaw.manifest.loaded",
  "oaw.network.loaded",
  "oaw.peer.requested",
  "agentpass.decision",
  "agentpass.approval.granted",
  "oaw.consent.requested",
  "oaw.consent.granted",
  "oaw.consent.declined",
  "oaw.peer.network.loaded",
  "oaw.peer.network.failed",
  "oaw.execution.started",
  "oaw.peer.observed",
  "oaw.peer.skipped",
  "oaw.execution.completed",
  "oaw.execution.failed",
] as const;
export type OawActivityType = (typeof OAW_ACTIVITY_TYPES)[number];

export type ExecutionStatus = "succeeded" | "handoff_ready" | "pending" | "input_required" | "failed" | "denied" | "approval_required" | "not_executable";

/** LifeMission's protocol-neutral result. `succeeded` only when the remote endpoint actually completed the task. */
export interface NormalizedExecutionResult {
  executionId: string;
  status: ExecutionStatus;
  protocol: AgentProtocol | null;
  protocolVersion: string | null;
  binding: string | null;
  endpointDomain: string | null;
  agentId: string;
  agentName: string;
  capabilityId: string;
  agentPass: AgentPassEvaluation | null;
  /** True when AgentPass required approval and the signed-in user explicitly approved this request. */
  approvedByUser: boolean;
  latencyMs: number | null;
  httpStatus: number | null;
  remoteState: string | null;
  taskId: string | null;
  contextId: string | null;
  /** Text parts from the response (artifacts, then message), truncated. */
  text: string | null;
  /** Structured (data) parts, truncated. */
  data: unknown[];
  /** OAW handoff: the execution plan loaded from the original URL. */
  plan?: OawExecutionPlan | null;
  error: { category: ExecutionErrorCategory; message: string; code?: number | string } | null;
}

/** agentActivity/{id}. Never contains secrets, authorization headers or message/response payloads. */
export interface AgentActivityEvent {
  id: string;
  executionId: string;
  missionId: string;
  actorUid: string;
  /** Who the line is attributed to in the Activity UI: "LifeMission", "AgentMarket", "AgentPass" or the agent name. */
  actor: string;
  eventType:
    | "capability.requested"
    | "agent.selected"
    | "agentpass.decision"
    | "a2a.request.sent"
    | "a2a.response.received"
    | "a2a.request.failed"
    | "oaw.network.loaded"
    | "oaw.network.failed"
    | "execution.blocked"
    | "result.accepted"
    | "result.rejected"
    // Mission planning (LifeMission Planner v1); executionId = "plan-<missionId>".
    | "mission.created"
    | "mission.planning.started"
    | "mission.planning.completed"
    | "mission.planning.failed"
    | "agentmarket.discovery.started"
    | "agentmarket.discovery.completed"
    | "agent.ranked"
    | "agentpass.evaluated"
    | "mission.plan.ready"
    // Mission execution (executionId = "mission-<missionId>"): results reported by the browser OAW runtime.
    | "mission.task.execution.requested"
    | "mission.planning.warning"
    | "mission.task.agent.changed"
    | "a2a.execution.started"
    | "mission.result.received"
    | "mission.receipt.created"
    // OAW browser runtime (executionId = "oaw-<id>"): the peer ran in the user's browser, not via Express.
    | OawActivityType;
  summary: string;
  agentId: string;
  agentName: string;
  protocol: AgentProtocol | null;
  capabilityId: string;
  status: string;
  authorizationDecision: AgentPassDecision | null;
  endpointDomain: string | null;
  errorCategory: ExecutionErrorCategory | OawErrorCategory | null;
  startedAt: string;
  completedAt: string | null;
  /** Who the step was directed at (trace "actor → target"), when meaningful. */
  target?: string | null;
  /** Mission planning: task id, ranking score and registry source of the agent. */
  taskId?: string;
  score?: number;
  source?: string;
  /** "oaw-browser-runtime": executed by the official OAW runtime in the user's browser (never the Express adapter). */
  via?: "oaw-browser-runtime" | "server-a2a-adapter";
  /** OAW: the published network URL that was requested/loaded (no query string). */
  networkUrl?: string | null;
  latencyMs: number | null;
  at: string;
}
