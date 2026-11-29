import { createHash } from "node:crypto";
import {
  EXTERNAL_UNSPECIFIED_PRICING,
  oawReadiness,
  type AgentAvailability,
  type AgentCapability,
  type ExistingAgenticSite,
  type ExistingNetwork,
  type OawRegistryRecord,
  type PeerResolution,
  type RegistryAgent,
  type RegistrySourceMembership,
  type AgentProtocol,
  type ExecutionSupport,
  type NandaPathInfo,
} from "../../shared/agentify";

/** LifeMission can build an execution plan for an OAW peer network (load from its original URL). */
export const OAW_EXECUTION: ExecutionSupport = { supported: true, protocol: "open-agentic-web", adapter: "oaw-peer-network", reason: "Loaded from its original URL by an Open Agentic Web runtime." };
import type { Store, VerificationRecord } from "../store/types";

/**
 * The ONE registry model for externally owned Open Agentic Web agents. Both ingestion paths use it:
 *   INDIVIDUAL: Agentify → import one agent → upsertExternalAgent
 *   SOURCE:     agentSources → sync → upsertExternalAgent for each network
 * Validation itself is the existing pipeline (server/oaw/existing.ts + the vendored reference validator).
 * The external publisher stays authoritative; Firestore is LifeMission's discovery index/cache.
 */

export const SPEC_PROFILE = "Open Agentic Web MVP Profile 0.3";
export const VALIDATOR = "cognizant-ai-labs/agentic-web@90d561d runtime/kernel.js validateNetwork + LifeMission manifest checks";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Canonical manifest URL: lower-case scheme/host, default port dropped, no query or fragment. */
export function canonicalManifestUrl(u: string): string {
  const url = new URL(u);
  url.hash = "";
  url.search = "";
  return url.href;
}

/** Stable protocol identity. Never the display name. */
export const externalIdentity = (manifestUrl: string, network: string, frontMan: string) => `oaw:${canonicalManifestUrl(manifestUrl)}#${network}@${frontMan}`;

/**
 * Deterministic registry id from the external identity: the same agent always maps to the same
 * document. The prefix is the identity's protocol scheme (oaw-, a2a-, mcp-).
 */
export const registryIdFor = (identity: string) => `${identity.slice(0, identity.indexOf(":"))}-${sha256(identity).slice(0, 16)}`;

/** Canonical identity of an A2A agent card / MCP server card: the canonical card URL. */
export const cardIdentity = (protocol: "a2a" | "mcp", cardUrl: string) => `${protocol}:${canonicalManifestUrl(cardUrl)}`;

export const registryIdForNetwork = (site: ExistingAgenticSite, n: ExistingNetwork) => registryIdFor(externalIdentity(site.manifestUrl, n.name, n.frontMan));

const capSegment = (s: string) => {
  const seg = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return /^[a-z]/.test(seg) ? seg : `n${seg}`;
};

/**
 * The site's OWN capabilities, preserved as published: the peer network itself and (for the site's
 * primary network, which runs the site's actions) one per site action with its declared effect.
 * Nothing is inferred from page text. `networkName` limits the result to one network's agent.
 */
export function capabilitiesFromExisting(site: ExistingAgenticSite, networkName?: string): AgentCapability[] {
  const source = new URL(site.manifestUrl).pathname;
  const primary = site.networks[0]?.name ?? site.brand;
  const caps: AgentCapability[] = [];
  for (const n of site.networks) {
    if (!n.name || (networkName && n.name !== networkName)) continue;
    const executable = site.runtime.executable && n.valid;
    caps.push({
      id: `oaw.${capSegment(n.name)}.network`,
      name: `${n.name} network (front man ${n.frontMan})`,
      description: n.description || `Published agent network ${n.name}.`,
      // Contacting a third-party agent network needs the user's consent (spec §3.2 "Consent").
      mode: "action",
      confidence: 1,
      evidence: [
        { type: "structured-data", text: `agent-manifest.json networks[] name "${n.name}", front_man "${n.frontMan}"`, source },
        ...(n.definitionFetched ? [{ type: "structured-data" as const, text: `Network definition ${n.valid ? "validated" : "failed validation"} (${n.agents.length} agents)`, source: n.definitionUrl }] : []),
      ],
      requiresApproval: true,
      executable,
      readiness: executable ? "executable" : n.valid ? "validated" : "detected",
      accepted: true,
      execution: { kind: "oaw-peer-network", network: n.name, where: "peer-runtime", runtimeUrl: site.siteBase },
    });
  }
  if (networkName && networkName !== primary) return caps;
  for (const t of site.actions?.tools ?? []) {
    const executable = site.runtime.executable && t.sharedWithPeers;
    caps.push({
      id: `oaw.${capSegment(primary)}.${capSegment(t.name)}`,
      name: t.name,
      description: t.description || `Site action ${t.name}.`,
      mode: t.mode,
      confidence: 1,
      evidence: [
        ...(t.listedInManifest ? [{ type: "structured-data" as const, text: `agent-manifest.json actions.agentTools lists "${t.name}"`, source }] : []),
        ...(t.declaredInModule ? [{ type: "structured-data" as const, text: `Action module registers "${t.name}" with effect "${t.effect}"`, source: site.actions?.moduleUrl ?? undefined }] : []),
      ],
      requiresApproval: t.mode !== "read",
      executable,
      readiness: executable ? "executable" : "validated",
      accepted: true,
      execution: { kind: "oaw-site-action", network: primary, tool: t.name, effect: t.effect, where: t.sharedWithPeers ? "peer-bridge" : "provider-page", runtimeUrl: site.siteBase },
    });
  }
  return caps;
}

/** Normalized execution metadata for one network. URLs, metadata and hashes — never a network copy. */
export function buildOawRecord(
  site: ExistingAgenticSite,
  n: ExistingNetwork,
  capabilities: AgentCapability[],
  load: { ok: boolean; detail: string; errors: string[]; testedAt: string },
  meta: { importedAt: string; importedBy: string; verifiedAt: string },
): OawRegistryRecord {
  return {
    source: "external",
    providerWebsite: site.siteBase,
    manifestUrl: site.manifestUrl,
    networkUrl: n.peerUrl,
    definitionUrl: n.definitionUrl,
    networkName: n.name,
    frontMan: n.frontMan,
    siteActions: capabilities
      .filter((c) => c.execution?.kind === "oaw-site-action")
      .map((c) => ({
        name: c.execution!.tool!,
        capabilityId: c.id,
        description: c.description,
        effect: c.execution!.effect ?? "unknown",
        mode: c.mode,
        requiresAgentPass: c.requiresApproval,
        where: c.execution!.where === "peer-bridge" ? "peer-bridge" : "provider-page",
      })),
    peerPolicy: site.peerPolicy,
    allowedPeers: site.allowedPeers,
    externalPeers: n.externalPeers,
    runtime: site.runtime,
    deployment: site.deployment,
    llmRouter: site.llmRouter,
    agentMcp: site.agentMcp,
    readiness: oawReadiness(capabilities),
    networkLoad: load,
    lastVerifiedAt: meta.verifiedAt,
    importedAt: meta.importedAt,
    importedBy: meta.importedBy,
    provenance: {
      specProfile: SPEC_PROFILE,
      validator: VALIDATOR,
      manifestSha256: site.manifestSha256,
      definitionSha256: n.definitionSha256,
      actionModuleSha256: site.actions?.moduleSha256 ?? null,
      fetchedAt: site.fetchedAt,
    },
  };
}

export function availabilityFromLoad(load: PeerResolution | null, at: string): AgentAvailability {
  if (!load) return { status: "unknown", checkedAt: null, checkType: "none", networkLoadPassed: null, websiteReachable: null, reason: "No network-load check has run." };
  return load.ok
    ? { status: "available", checkedAt: at, checkType: "oaw-network-load", networkLoadPassed: true, websiteReachable: true, reason: `Network loaded from its original URL (${load.network} → ${load.frontMan}).` }
    : {
        status: "unavailable",
        checkedAt: at,
        checkType: "oaw-network-load",
        networkLoadPassed: false,
        websiteReachable: !!load.manifestSha256,
        reason: load.errors[0] ?? "The network could not be loaded from its original URL.",
      };
}

// ---------------------------------------------------------------------------------------------
// Discovery/import paths (memberships). Paths are provenance, never identity.
// ---------------------------------------------------------------------------------------------

/** The canonical identity of an existing record, including records written before identity keys existed. */
export function identityOf(a: RegistryAgent): string | null {
  if (a.source !== "external" && a.type !== "open-agentic-web") return null;
  if (a.externalIdentityKey) return a.externalIdentityKey;
  if (a.externalCard) return cardIdentity(a.externalCard.protocol, a.externalCard.cardUrl);
  if (a.provenance?.externalIdentity) return a.provenance.externalIdentity;
  if (a.oaw?.manifestUrl && a.oaw.networkName && a.oaw.frontMan) return externalIdentity(a.oaw.manifestUrl, a.oaw.networkName, a.oaw.frontMan);
  return null;
}

type LegacyProvenance = { ingestion?: string; sourceId?: string | null; sourceType?: string | null; sourceUrl?: string | null; removedAt?: string | null };

/** Paths of a record; legacy records (single provenance.sourceId) are mapped to one path. */
export function membershipsOf(a: RegistryAgent): RegistrySourceMembership[] {
  if (a.registrySources?.length) return a.registrySources;
  if (a.source !== "external") return [];
  const legacy = (a.provenance ?? {}) as LegacyProvenance;
  const first = a.provenance?.firstSeenAt ?? a.oaw?.importedAt ?? a.createdAt;
  const last = a.provenance?.lastSeenAt ?? a.oaw?.lastVerifiedAt ?? a.updatedAt;
  const removed = a.sourceStatus === "removed";
  if (legacy.ingestion === "source-sync" && legacy.sourceId) {
    return [{ type: "agent-source", sourceId: legacy.sourceId, sourceName: null, sourceType: legacy.sourceType ?? null, sourceUrl: legacy.sourceUrl ?? null, status: removed ? "removed" : "active", firstSeenAt: first, lastSeenAt: last, removedAt: removed ? legacy.removedAt ?? last : null, addedBy: a.ownerUid }];
  }
  return [{ type: "agentify-import", sourceId: null, sourceName: null, sourceType: null, sourceUrl: null, status: removed ? "removed" : "active", firstSeenAt: first, lastSeenAt: last, removedAt: null, addedBy: a.oaw?.importedBy ?? a.ownerUid }];
}

export const pathKey = (m: Pick<RegistrySourceMembership, "type" | "sourceId">) => `${m.type}:${m.sourceId ?? ""}`;
export const minIso = (...v: (string | null | undefined)[]) => v.filter((x): x is string => !!x).sort()[0];
export const maxIso = (...v: (string | null | undefined)[]) => v.filter((x): x is string => !!x).sort().at(-1);

/** Union of paths by (type, sourceId): earliest firstSeenAt, latest lastSeenAt, active if any copy is active. */
export function mergeMemberships(...lists: RegistrySourceMembership[][]): RegistrySourceMembership[] {
  const out = new Map<string, RegistrySourceMembership>();
  for (const m of lists.flat()) {
    const cur = out.get(pathKey(m));
    if (!cur) {
      out.set(pathKey(m), { ...m });
      continue;
    }
    const active = cur.status === "active" || m.status === "active";
    out.set(pathKey(m), {
      ...cur,
      sourceName: m.sourceName ?? cur.sourceName,
      sourceType: m.sourceType ?? cur.sourceType,
      sourceUrl: m.sourceUrl ?? cur.sourceUrl,
      status: active ? "active" : "removed",
      firstSeenAt: minIso(cur.firstSeenAt, m.firstSeenAt)!,
      lastSeenAt: maxIso(cur.lastSeenAt, m.lastSeenAt)!,
      removedAt: active ? null : maxIso(cur.removedAt, m.removedAt) ?? null,
      addedBy: cur.firstSeenAt <= m.firstSeenAt ? cur.addedBy : m.addedBy,
      nanda: m.nanda ?? cur.nanda ?? null,
    });
  }
  return [...out.values()];
}

export const sourceIdsOf = (paths: RegistrySourceMembership[]) => [...new Set(paths.filter((p) => p.type === "agent-source" && p.sourceId).map((p) => p.sourceId!))];

/** At least one active path, where an agent-source path only counts while its source is enabled. */
export function hasLivePath(a: RegistryAgent, disabledSources: Set<string>): { ok: boolean; reason: string } {
  if (a.source !== "external") return { ok: true, reason: "" };
  const paths = membershipsOf(a);
  const active = paths.filter((p) => p.status === "active");
  if (!active.length) return { ok: false, reason: "No longer listed by any source." };
  if (!active.some((p) => p.type === "agentify-import" || !disabledSources.has(p.sourceId ?? ""))) return { ok: false, reason: "Its only sources are disabled." };
  return { ok: true, reason: "" };
}

/**
 * Whether LifeMission may discover/select an agent for execution. Historical records are kept;
 * this is the gate that keeps removed, failed, unavailable and disabled-only agents out.
 */
/** Registry-level gate (status, validation, verification, provenance paths, availability), independent of protocol. */
export function registryGate(a: RegistryAgent, disabledSources: Set<string>): { ok: boolean; reason: string } {
  if (a.status !== "PUBLISHED") return { ok: false, reason: `Status is ${a.status}.` };
  if (a.sourceStatus === "invalid") return { ok: false, reason: "Failed validation at its last check." };
  if (a.verificationStatus === "FAILED" || a.verificationStatus === "UNVERIFIED") return { ok: false, reason: `Verification is ${a.verificationStatus}.` };
  const live = hasLivePath(a, disabledSources);
  if (!live.ok) return live;
  if (a.availability?.status === "unavailable") return { ok: false, reason: `Unavailable: ${a.availability.reason}` };
  return { ok: true, reason: "" };
}

export function isDiscoverable(a: RegistryAgent, disabledSources: Set<string>): { ok: boolean; reason: string } {
  if (a.status !== "PUBLISHED") return { ok: false, reason: `Status is ${a.status}.` };
  if (a.sourceStatus === "invalid") return { ok: false, reason: "Failed validation at its last check." };
  if (a.verificationStatus === "FAILED" || a.verificationStatus === "UNVERIFIED") return { ok: false, reason: `Verification is ${a.verificationStatus}.` };
  if (a.execution && !a.execution.supported) return { ok: false, reason: `Execution adapter not supported (${a.execution.protocol}): ${a.execution.reason}` };
  const live = hasLivePath(a, disabledSources);
  if (!live.ok) return live;
  if (a.availability?.status === "unavailable") return { ok: false, reason: `Unavailable: ${a.availability.reason}` };
  return { ok: true, reason: "" };
}

// ---------------------------------------------------------------------------------------------
// Duplicate reconciliation: one canonical document per external identity.
// ---------------------------------------------------------------------------------------------

/**
 * Finds every record with this identity (any id, including legacy ids), merges them into the
 * deterministic canonical document and archives the rest. Returns the canonical record, if any.
 * Safe to run repeatedly; a no-op when there is nothing to merge.
 */
export async function reconcileIdentity(store: Store, identity: string, at: string, actorUid: string): Promise<RegistryAgent | null> {
  const canonicalId = registryIdFor(identity);
  // oaw:<manifest>#net@front → manifest URL; a2a:/mcp:<card URL> → card URL (stored in manifestUrl).
  const rest = identity.slice(identity.indexOf(":") + 1);
  const manifestUrl = identity.startsWith("oaw:") ? rest.slice(0, rest.lastIndexOf("#")) : rest;
  const candidates = (await store.agents.findByManifestUrl(manifestUrl)).filter((a) => identityOf(a) === identity);
  const canonical = candidates.find((a) => a.id === canonicalId) ?? (await store.agents.get(canonicalId));
  const dups = candidates.filter((a) => a.id !== canonicalId);
  if (!dups.length) return canonical ?? null;

  const all = [...(canonical ? [canonical] : []), ...dups];
  const verifiedAt = (a: RegistryAgent) => a.oaw?.lastVerifiedAt ?? a.provenance?.lastVerifiedAt ?? a.updatedAt;
  const freshest = [...all].sort((a, b) => verifiedAt(b).localeCompare(verifiedAt(a)))[0];
  const earliest = [...all].sort((a, b) => (a.oaw?.importedAt ?? a.createdAt).localeCompare(b.oaw?.importedAt ?? b.createdAt))[0];
  const latestAvail = [...all].filter((a) => a.availability?.checkedAt).sort((a, b) => b.availability!.checkedAt!.localeCompare(a.availability!.checkedAt!))[0];
  const latestLoad = [...all].filter((a) => a.oaw?.networkLoad?.testedAt).sort((a, b) => b.oaw!.networkLoad.testedAt.localeCompare(a.oaw!.networkLoad.testedAt))[0];
  const paths = mergeMemberships(...all.map(membershipsOf));
  const prov = freshest.provenance ?? null;

  const merged: RegistryAgent = {
    ...freshest,
    id: canonicalId,
    externalIdentityKey: identity,
    ownerUid: earliest.ownerUid,
    draftId: all.map((a) => a.draftId).find(Boolean) ?? "",
    createdAt: minIso(...all.map((a) => a.createdAt))!,
    publishedAt: minIso(...all.map((a) => a.publishedAt))!,
    updatedAt: at,
    availability: latestAvail?.availability ?? freshest.availability,
    registrySources: paths,
    registrySourceIds: sourceIdsOf(paths),
    sourceStatus: freshest.sourceStatus === "invalid" ? "invalid" : paths.some((p) => p.status === "active") ? "active" : "removed",
    oaw: freshest.oaw
      ? {
          ...freshest.oaw,
          importedAt: minIso(...all.map((a) => a.oaw?.importedAt))!,
          importedBy: earliest.oaw?.importedBy ?? earliest.ownerUid,
          lastVerifiedAt: maxIso(...all.map((a) => a.oaw?.lastVerifiedAt))!,
          networkLoad: latestLoad?.oaw?.networkLoad ?? freshest.oaw.networkLoad,
        }
      : freshest.oaw,
    provenance: {
      manifestUrl: freshest.oaw?.manifestUrl ?? freshest.manifestUrl,
      networkUrl: freshest.oaw?.networkUrl ?? freshest.networkUrl,
      externalIdentity: identity,
      contentHashes: prov?.contentHashes ?? {
        manifest: freshest.oaw?.provenance.manifestSha256 ?? "",
        definition: freshest.oaw?.provenance.definitionSha256 ?? null,
        actionModule: freshest.oaw?.provenance.actionModuleSha256 ?? null,
      },
      firstSeenAt: minIso(...all.map((a) => a.provenance?.firstSeenAt ?? a.oaw?.importedAt ?? a.createdAt))!,
      lastSeenAt: maxIso(...all.map((a) => a.provenance?.lastSeenAt ?? a.updatedAt))!,
      lastVerifiedAt: maxIso(...all.map(verifiedAt))!,
      lastChangedAt: maxIso(...all.map((a) => a.provenance?.lastChangedAt ?? a.updatedAt))!,
    },
  };
  // Drop legacy single-path provenance fields if present.
  for (const k of ["ingestion", "sourceId", "sourceType", "sourceUrl", "removedAt"]) delete (merged.provenance as unknown as Record<string, unknown>)[k];

  await store.agents.put(merged);
  for (const d of dups) await store.agents.archive(d, canonicalId, at);
  // Repoint source membership lists at the canonical id.
  for (const src of await store.sources.list()) {
    if (src.agentIds.some((x) => dups.some((d) => d.id === x))) {
      await store.sources.put({ ...src, agentIds: [...new Set(src.agentIds.map((x) => (dups.some((d) => d.id === x) ? canonicalId : x)))] });
    }
  }
  await store.audit.append({
    type: "agent.registry.deduplicated",
    actorUid,
    subjectId: canonicalId,
    detail: { externalIdentity: identity, canonicalId, mergedIds: dups.map((d) => d.id), paths: paths.map(pathKey) },
    at,
  });
  return merged;
}

/** Migration: reconciles every identity that has more than one document (or a legacy id). */
export async function deduplicateRegistry(store: Store, at: string, actorUid: string, apply: boolean) {
  const groups = new Map<string, string[]>();
  for (const a of await store.agents.listAll(5000)) {
    const id = identityOf(a);
    if (id) groups.set(id, [...(groups.get(id) ?? []), a.id]);
  }
  const plan = [...groups.entries()]
    .filter(([identity, ids]) => ids.length > 1 || ids[0] !== registryIdFor(identity))
    .map(([identity, ids]) => ({ identity, canonicalId: registryIdFor(identity), ids }));
  if (apply) for (const p of plan) await reconcileIdentity(store, p.identity, at, actorUid);
  return plan;
}

// ---------------------------------------------------------------------------------------------
// Upsert (both ingestion paths)
// ---------------------------------------------------------------------------------------------

export interface Ingestion {
  /** "revalidate": a freshness re-check (execution plan) — refreshes the record but adds no path. */
  kind: "agentify" | "source-sync" | "revalidate";
  sourceId: string | null;
  sourceName?: string | null;
  sourceType: string | null;
  sourceUrl: string | null;
  /** NANDA registry evidence for this path (registry sources only). */
  nanda?: NandaPathInfo | null;
}

/** Protocols backed by evidence: the record's own protocol plus "nanda" when any path is a NANDA registration. */
export function protocolsFor(base: AgentProtocol[], paths: RegistrySourceMembership[]): AgentProtocol[] {
  return [...new Set([...base, ...(paths.some((p) => p.nanda) ? (["nanda"] as AgentProtocol[]) : [])])];
}

/** Latest NANDA registration across paths (registration ≠ verification). */
export const nandaRegistration = (paths: RegistrySourceMembership[]) => {
  const n = paths.filter((p) => p.nanda && p.status === "active").sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))[0];
  return n ? { nanda: n.nanda! } : null;
};

export interface UpsertInput {
  site: ExistingAgenticSite;
  network: ExistingNetwork;
  load: PeerResolution | null;
  ingestion: Ingestion;
  actorUid: string;
  draftId?: string;
  verificationId?: string | null;
  websiteReachable?: boolean;
  httpStatus?: number;
}

export interface UpsertResult {
  agentId: string | null;
  agent: RegistryAgent | null;
  classification: "NEW" | "CHANGED" | "UNCHANGED" | "INVALID";
  reason: string;
}

const hashesOf = (site: ExistingAgenticSite, n: ExistingNetwork) => ({ manifest: site.manifestSha256, definition: n.definitionSha256, actionModule: site.actions?.moduleSha256 ?? null });

/** Adds/refreshes one path; any other paths are kept untouched. */
export function withPath(paths: RegistrySourceMembership[], ing: Ingestion, actorUid: string, at: string): RegistrySourceMembership[] {
  if (ing.kind === "revalidate") return paths;
  const path: RegistrySourceMembership = {
    type: ing.kind === "source-sync" ? "agent-source" : "agentify-import",
    sourceId: ing.kind === "source-sync" ? ing.sourceId : null,
    sourceName: ing.sourceName ?? null,
    sourceType: ing.sourceType,
    sourceUrl: ing.sourceUrl,
    status: "active",
    firstSeenAt: at,
    lastSeenAt: at,
    removedAt: null,
    addedBy: actorUid,
    ...(ing.nanda ? { nanda: ing.nanda } : {}),
  };
  const cur = paths.find((p) => pathKey(p) === pathKey(path));
  if (!cur) return [...paths, path];
  return paths.map((p) =>
    p === cur
      ? { ...cur, sourceName: path.sourceName ?? cur.sourceName, sourceUrl: path.sourceUrl ?? cur.sourceUrl, status: "active", lastSeenAt: at, removedAt: null, ...(ing.nanda ? { nanda: ing.nanda } : {}) }
      : p,
  );
}

/** Validates one external network and creates/updates its ONE registry record. */
export async function upsertExternalAgent(store: Store, input: UpsertInput, at: string): Promise<UpsertResult> {
  const { site, network: n } = input;
  const identity = externalIdentity(site.manifestUrl, n.name, n.frontMan);
  const id = registryIdFor(identity);
  // Heal duplicates (e.g. records written under an older id scheme) before deciding NEW/CHANGED/UNCHANGED.
  const existing = await reconcileIdentity(store, identity, at, input.actorUid);
  const hashes = hashesOf(site, n);
  const valid = site.manifestValid && n.valid && !!n.name && !!n.frontMan;
  const errors = [...site.manifestErrors, ...n.errors];
  const availability = availabilityFromLoad(input.load, at);
  const paths = withPath(existing ? membershipsOf(existing) : [], input.ingestion, input.actorUid, at);
  const pathFields = {
    externalIdentityKey: identity,
    registrySources: paths,
    registrySourceIds: sourceIdsOf(paths),
    protocols: protocolsFor(["open-agentic-web"], paths),
    registration: nandaRegistration(paths),
    execution: OAW_EXECUTION,
  };

  // ---- Verification record (AgentPass) ----
  const verificationId = input.verificationId ?? existing?.verificationId ?? `ver-${id}`;
  const prior = await store.verifications.get(verificationId);
  const verification: VerificationRecord = {
    id: verificationId,
    draftId: input.draftId ?? prior?.draftId ?? "",
    agentId: id,
    ownerUid: prior?.ownerUid ?? input.actorUid,
    status: valid ? "PARTIALLY_VERIFIED" : "FAILED",
    websiteReachable: input.websiteReachable ?? availability.websiteReachable ?? false,
    https: new URL(site.manifestUrl).protocol === "https:",
    finalUrl: site.manifestUrl,
    httpStatus: input.httpStatus ?? 200,
    contentSha256: sha256(`${hashes.manifest}:${hashes.definition}:${hashes.actionModule}`),
    manifestValid: site.manifestValid,
    networkValid: n.valid,
    networkErrors: n.errors,
    manifestErrors: site.manifestErrors,
    domainOwnershipVerified: false,
    executionVerified: false,
    validator: VALIDATOR,
    createdAt: prior?.createdAt ?? at,
    updatedAt: at,
  };

  if (!valid) {
    if (!existing) return { agentId: null, agent: null, classification: "INVALID", reason: errors[0] ?? "Failed validation." };
    await store.verifications.put(verification);
    await store.agents.patch(id, {
      ...pathFields,
      verificationStatus: "FAILED",
      sourceStatus: "invalid",
      availability,
      capabilities: existing.capabilities.map((c) => ({ ...c, executable: false })),
      ...(existing.provenance ? { provenance: { ...existing.provenance, lastSeenAt: at, lastVerifiedAt: at } } : {}),
      updatedAt: at,
    });
    return { agentId: id, agent: await store.agents.get(id), classification: "INVALID", reason: errors[0] ?? "Failed validation." };
  }

  await store.verifications.put(verification);
  const prev = existing?.provenance?.contentHashes ?? (existing?.oaw ? { manifest: existing.oaw.provenance.manifestSha256, definition: existing.oaw.provenance.definitionSha256, actionModule: existing.oaw.provenance.actionModuleSha256 } : null);
  const same = !!prev && prev.manifest === hashes.manifest && prev.definition === hashes.definition && prev.actionModule === hashes.actionModule;
  const healthy = existing && existing.sourceStatus !== "invalid" && existing.verificationStatus !== "FAILED" && (existing.sourceStatus !== "removed" || paths.some((p) => p.status === "active"));
  const wasRemoved = existing?.sourceStatus === "removed";
  const load = { ok: !!input.load?.ok, detail: availability.reason, errors: input.load?.errors ?? [], testedAt: at };

  if (existing && same && healthy && !wasRemoved && existing.oaw && existing.provenance) {
    // UNCHANGED: refresh evidence/timestamps and paths only; no new record, no destructive rewrite.
    await store.agents.patch(id, {
      ...pathFields,
      availability,
      sourceStatus: "active",
      verificationStatus: "PARTIALLY_VERIFIED",
      provenance: { ...existing.provenance, lastSeenAt: at, lastVerifiedAt: at },
      oaw: { ...existing.oaw, lastVerifiedAt: at, networkLoad: load },
      updatedAt: at,
    });
    return { agentId: id, agent: await store.agents.get(id), classification: "UNCHANGED", reason: "Content hashes unchanged; revalidated and reloaded." };
  }

  // NEW or CHANGED: full record, preserving historical metadata.
  const capabilities = capabilitiesFromExisting(site, n.name);
  const readiness = oawReadiness(capabilities);
  const agent: RegistryAgent = {
    id,
    ownerUid: existing?.ownerUid ?? input.actorUid, // who first listed it in LifeMission; not the agent's owner
    businessId: null,
    draftId: input.draftId ?? existing?.draftId ?? "",
    name: site.networks.length > 1 ? `${site.brand} · ${n.name}` : site.brand,
    description: n.description,
    providerName: site.brand,
    sourceWebsite: site.siteBase,
    type: "open-agentic-web",
    source: "external",
    pricing: EXTERNAL_UNSPECIFIED_PRICING,
    integrationLevel: "native-agentic",
    capabilities,
    capabilityIds: capabilities.map((c) => c.id),
    manifestUrl: site.manifestUrl,
    networkUrl: n.peerUrl,
    oaw: buildOawRecord(site, n, capabilities, load, {
      importedAt: existing?.oaw?.importedAt ?? at,
      importedBy: existing?.oaw?.importedBy ?? input.actorUid,
      verifiedAt: at,
    }),
    availability,
    sourceStatus: "active",
    ...pathFields,
    provenance: {
      manifestUrl: site.manifestUrl,
      networkUrl: n.peerUrl,
      externalIdentity: identity,
      contentHashes: hashes,
      firstSeenAt: existing?.provenance?.firstSeenAt ?? existing?.createdAt ?? at,
      lastSeenAt: at,
      lastVerifiedAt: at,
      lastChangedAt: same && existing?.provenance ? existing.provenance.lastChangedAt : at,
    },
    status: "PUBLISHED",
    verificationStatus: "PARTIALLY_VERIFIED",
    verificationId,
    verification: { websiteReachable: verification.websiteReachable, manifestValid: true, networkValid: true, executionVerified: false, domainOwnershipVerified: false },
    executionReadiness: { executable: readiness.remoteSiteActions, total: readiness.siteActions },
    createdAt: existing?.createdAt ?? at,
    updatedAt: at,
    publishedAt: existing?.publishedAt ?? at,
  };
  await store.agents.put(agent);
  return {
    agentId: id,
    agent,
    classification: existing ? "CHANGED" : "NEW",
    reason: !existing ? "First seen; validated and listed." : !same ? "Published content changed; revalidated and updated." : "Restored after being removed or invalid.",
  };
}

/**
 * Removes ONE path (a source no longer listing it, or an Agentify import withdrawn). The record is
 * kept; it only leaves discovery when no active path remains.
 */
export async function removePath(store: Store, agent: RegistryAgent, match: Pick<RegistrySourceMembership, "type" | "sourceId">, at: string, reason: string): Promise<RegistryAgent> {
  const paths = membershipsOf(agent).map((p) => (pathKey(p) === pathKey(match) && p.status === "active" ? { ...p, status: "removed" as const, removedAt: at } : p));
  const anyActive = paths.some((p) => p.status === "active");
  await store.agents.patch(agent.id, {
    externalIdentityKey: identityOf(agent) ?? undefined,
    registrySources: paths,
    registrySourceIds: sourceIdsOf(paths),
    sourceStatus: agent.sourceStatus === "invalid" ? "invalid" : anyActive ? "active" : "removed",
    ...(anyActive ? {} : { availability: { status: "unavailable", checkedAt: at, checkType: "none", networkLoadPassed: null, websiteReachable: null, reason } }),
    updatedAt: at,
  });
  return (await store.agents.get(agent.id))!;
}
