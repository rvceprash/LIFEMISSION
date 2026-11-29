import {
  EXTERNAL_UNSPECIFIED_PRICING,
  type AgentAvailability,
  type AgentCapability,
  type ExecutionSupport,
  type ExternalCardRecord,
  type RegistryAgent,
} from "../../shared/agentify";
import type { Store, VerificationRecord } from "../store/types";
import type { ExecutionReadinessState } from "../../shared/agentify";
import { selectA2AInterface } from "./nanda";
import {
  VALIDATOR,
  cardIdentity,
  membershipsOf,
  nandaRegistration,
  protocolsFor,
  reconcileIdentity,
  registryIdFor,
  sourceIdsOf,
  withPath,
  type Ingestion,
  type UpsertResult,
} from "./externalAgents";

/**
 * Registry records for agents that publish an A2A agent card or MCP server card (e.g. found through
 * the NANDA Index). Same identity/path/reconciliation model as OAW agents. Nothing here is executed:
 * LifeMission has no A2A/MCP execution adapter yet, so these are listed but never selected to run.
 */

/**
 * Card-level execution readiness. EXECUTABLE_NOW only when the card is valid, an invocation endpoint is
 * resolvable, its binding/version is implemented by the A2A adapter, no credentials are required, it
 * accepts text input, and the endpoint answered a reachability check. A valid card alone is not enough.
 */
export function cardReadiness(card: ExternalCardRecord, requireHttps = true): { state: ExecutionReadinessState; reasons: string[]; iface: { url: string; binding: string; version: string } | null } {
  if (card.protocol === "mcp") return { state: "ADAPTER_REQUIRED", reasons: ["MCP execution adapter is not implemented yet."], iface: null };
  if (!card.valid) return { state: "UNAVAILABLE", reasons: card.errors.length ? card.errors : ["Agent card failed validation."], iface: null };
  if (card.interfaces === undefined) return { state: "UNAVAILABLE", reasons: ["Card was imported before interfaces were recorded; sync the source to refresh it."], iface: null };
  const sel = selectA2AInterface(card, requireHttps);
  if (!sel.iface) return { state: card.interfaces.length ? "ADAPTER_REQUIRED" : "DISCOVERY_ONLY", reasons: [sel.reason], iface: null };
  if (card.authRequired) {
    return { state: "ADAPTER_REQUIRED", reasons: [`Authentication required (${card.authentication.join(", ") || "declared security requirements"}); LifeMission holds no credentials for this agent.`], iface: sel.iface };
  }
  const modes = card.inputModes ?? [];
  if (modes.length && !modes.some((m) => m === "text/plain" || m === "text" || m.startsWith("text/"))) {
    return { state: "ADAPTER_REQUIRED", reasons: [`The agent does not accept text input (input modes: ${modes.join(", ")}).`], iface: sel.iface };
  }
  if (!card.endpointCheck) return { state: "UNAVAILABLE", reasons: ["Endpoint reachability has not been checked yet; sync the source."], iface: sel.iface };
  if (!card.endpointCheck.reachable) return { state: "UNAVAILABLE", reasons: [`Endpoint unreachable (${card.endpointCheck.error ?? "network error"}).`], iface: sel.iface };
  return { state: "EXECUTABLE_NOW", reasons: [`A2A ${sel.iface.version} over ${sel.iface.binding} at ${new URL(sel.iface.url).host}; no credentials required; endpoint reachable.`], iface: sel.iface };
}

export const executionFor = (card: ExternalCardRecord, requireHttps = true): ExecutionSupport => {
  const r = cardReadiness(card, requireHttps);
  return {
    supported: r.state === "EXECUTABLE_NOW",
    protocol: card.protocol,
    adapter: r.state === "EXECUTABLE_NOW" ? `a2a-jsonrpc-${r.iface!.version}` : null,
    reason: r.reasons[0] ?? "",
  };
};

const capSegment = (s: string) => {
  const seg = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return /^[a-z]/.test(seg) ? seg : `n${seg}`;
};

/** Capabilities a card declares (A2A skills), never executable. Mode is conservative ("action": contacting a third party needs consent). */
export function capabilitiesFromCard(card: ExternalCardRecord, publisher: string, executable = false): AgentCapability[] {
  const ns = `${card.protocol}.${capSegment(publisher)}`;
  const runtime = { kind: card.protocol === "a2a" ? ("a2a-agent" as const) : ("mcp-server" as const), network: card.name, where: "external-runtime" as const, runtimeUrl: card.endpoint ?? card.cardUrl };
  const base: AgentCapability = {
    id: `${ns}.${card.protocol === "a2a" ? "agent" : "server"}`,
    name: card.name,
    description: card.description || `${card.protocol.toUpperCase()} ${card.protocol === "a2a" ? "agent" : "server"} ${card.name}.`,
    mode: "action",
    confidence: 1,
    evidence: [{ type: "structured-data", text: `${card.protocol === "a2a" ? "A2A agent card" : "MCP server card"} "${card.name}"`, source: card.cardUrl }],
    requiresApproval: true,
    executable,
    readiness: executable ? "executable" : card.valid ? "validated" : "detected",
    accepted: true,
    execution: runtime,
  };
  const skills = card.skills.slice(0, 30).map((sk) => ({
    ...base,
    id: `${ns}.${capSegment(sk.id || sk.name)}`,
    name: sk.name || sk.id,
    description: sk.description || sk.name,
    evidence: [{ type: "structured-data" as const, text: `Agent card skill "${sk.id || sk.name}"`, source: card.cardUrl }],
  }));
  const seen = new Set<string>();
  return [base, ...skills].filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

export interface CardUpsertInput {
  card: ExternalCardRecord;
  /** Display publisher (NANDA publisher / card provider). */
  publisher: { identifier: string; displayName: string } | null;
  ingestion: Ingestion;
  actorUid: string;
  /** Default true; tests relax it for a local fixture server. */
  requireHttps?: boolean;
}

const availabilityFromCard = (_card: ExternalCardRecord, at: string): AgentAvailability => ({
  status: "available",
  checkedAt: at,
  checkType: "agent-card-fetch",
  networkLoadPassed: null,
  websiteReachable: true,
  reason: "Agent card fetched and parsed; the runtime endpoint was not invoked.",
});

/** Creates/updates ONE registry record for a card agent (NEW / CHANGED / UNCHANGED / INVALID). */
export async function upsertCardAgent(store: Store, input: CardUpsertInput, at: string): Promise<UpsertResult> {
  const { card } = input;
  const identity = cardIdentity(card.protocol, card.cardUrl);
  const id = registryIdFor(identity);
  const existing = await reconcileIdentity(store, identity, at, input.actorUid);
  const paths = withPath(existing ? membershipsOf(existing) : [], input.ingestion, input.actorUid, at);
  const common = {
    externalIdentityKey: identity,
    registrySources: paths,
    registrySourceIds: sourceIdsOf(paths),
    protocols: protocolsFor([card.protocol], paths),
    registration: nandaRegistration(paths),
    execution: executionFor(card, input.requireHttps ?? true),
  };
  const verificationId = existing?.verificationId ?? `ver-${id}`;
  const prior = await store.verifications.get(verificationId);
  const verification: VerificationRecord = {
    id: verificationId,
    draftId: "",
    agentId: id,
    ownerUid: prior?.ownerUid ?? input.actorUid,
    status: card.valid ? "PARTIALLY_VERIFIED" : "FAILED",
    websiteReachable: true,
    https: new URL(card.cardUrl).protocol === "https:",
    finalUrl: card.cardUrl,
    httpStatus: 200,
    contentSha256: card.sha256,
    manifestValid: card.valid,
    networkValid: card.valid,
    networkErrors: [],
    manifestErrors: card.errors,
    domainOwnershipVerified: false,
    executionVerified: false,
    validator: `${VALIDATOR}; ${card.protocol} card structural checks`,
    createdAt: prior?.createdAt ?? at,
    updatedAt: at,
  };
  await store.verifications.put(verification);

  if (!card.valid) {
    if (!existing) return { agentId: null, agent: null, classification: "INVALID", reason: card.errors[0] ?? "Card failed validation." };
    await store.agents.patch(id, { ...common, verificationStatus: "FAILED", sourceStatus: "invalid", externalCard: card, updatedAt: at });
    return { agentId: id, agent: await store.agents.get(id), classification: "INVALID", reason: card.errors[0] ?? "Card failed validation." };
  }

  const same = existing?.externalCard?.sha256 === card.sha256 && existing.sourceStatus === "active" && existing.verificationStatus !== "FAILED";
  if (existing && same && existing.provenance) {
    // Same card bytes: refresh parsed metadata (interfaces, endpoint check) and the executable flags.
    const executable = common.execution.supported;
    await store.agents.patch(id, {
      ...common,
      availability: availabilityFromCard(card, at),
      externalCard: card,
      capabilities: existing.capabilities.map((c) => ({ ...c, executable, readiness: executable ? "executable" : c.readiness === "executable" ? "validated" : c.readiness })),
      executionReadiness: { executable: executable ? existing.capabilities.length : 0, total: existing.capabilities.length },
      provenance: { ...existing.provenance, lastSeenAt: at, lastVerifiedAt: at },
      updatedAt: at,
    });
    return { agentId: id, agent: await store.agents.get(id), classification: "UNCHANGED", reason: "Card unchanged; re-fetched and revalidated." };
  }

  const publisher = input.publisher?.displayName || card.provider?.organization || new URL(card.cardUrl).hostname;
  const capabilities = capabilitiesFromCard(card, input.publisher?.identifier || new URL(card.cardUrl).hostname, common.execution.supported);
  const agent: RegistryAgent = {
    id,
    ownerUid: existing?.ownerUid ?? input.actorUid,
    businessId: null,
    draftId: "",
    name: card.name,
    description: card.description,
    providerName: publisher,
    sourceWebsite: card.provider?.url ?? (input.publisher?.identifier ? `https://${input.publisher.identifier}` : new URL(card.cardUrl).origin),
    type: card.protocol === "a2a" ? "a2a-agent" : "mcp-server",
    source: "external",
    pricing: EXTERNAL_UNSPECIFIED_PRICING,
    integrationLevel: "native-agentic",
    capabilities,
    capabilityIds: capabilities.map((c) => c.id),
    // For card agents these are the card URL (discovery artifact) and the declared runtime endpoint.
    manifestUrl: card.cardUrl,
    networkUrl: card.endpoint ?? card.cardUrl,
    oaw: null,
    externalCard: card,
    availability: availabilityFromCard(card, at),
    sourceStatus: "active",
    ...common,
    provenance: {
      manifestUrl: card.cardUrl,
      networkUrl: card.endpoint ?? card.cardUrl,
      externalIdentity: identity,
      contentHashes: { manifest: card.sha256, definition: null, actionModule: null },
      firstSeenAt: existing?.provenance?.firstSeenAt ?? existing?.createdAt ?? at,
      lastSeenAt: at,
      lastVerifiedAt: at,
      lastChangedAt: at,
    },
    status: "PUBLISHED",
    verificationStatus: "PARTIALLY_VERIFIED",
    verificationId,
    verification: { websiteReachable: true, manifestValid: true, networkValid: true, executionVerified: false, domainOwnershipVerified: false },
    executionReadiness: { executable: common.execution.supported ? capabilities.length : 0, total: capabilities.length },
    createdAt: existing?.createdAt ?? at,
    updatedAt: at,
    publishedAt: existing?.publishedAt ?? at,
  };
  await store.agents.put(agent);
  return { agentId: id, agent, classification: existing ? "CHANGED" : "NEW", reason: existing ? "Card content changed; revalidated and updated." : "First seen; card validated and listed." };
}

/** The card could not be fetched this time: keep the record and path, mark it unavailable (not removed, not failed). */
export async function markCardUnavailable(store: Store, protocol: "a2a" | "mcp", cardUrl: string, ingestion: Ingestion, actorUid: string, reason: string, at: string): Promise<UpsertResult> {
  const identity = cardIdentity(protocol, cardUrl);
  const existing = await reconcileIdentity(store, identity, at, actorUid);
  if (!existing) return { agentId: null, agent: null, classification: "INVALID", reason };
  const paths = withPath(membershipsOf(existing), ingestion, actorUid, at);
  await store.agents.patch(existing.id, {
    registrySources: paths,
    registrySourceIds: sourceIdsOf(paths),
    availability: { status: "unavailable", checkedAt: at, checkType: "agent-card-fetch", networkLoadPassed: null, websiteReachable: false, reason },
    updatedAt: at,
  });
  return { agentId: existing.id, agent: await store.agents.get(existing.id), classification: "INVALID", reason };
}
