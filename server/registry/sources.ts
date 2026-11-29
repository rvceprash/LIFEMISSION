import { createHash } from "node:crypto";
import { EXTERNAL_UNSPECIFIED_PRICING } from "../../shared/agentify";
import {
  SUPPORTED_SOURCE_KINDS,
  type AgentSource,
  type AgentSourceKind,
  type SourcePreview,
  type SourceTestResult,
  type SyncAgentResult,
  type SyncSummary,
} from "../../shared/sources";
import { AgentifyError } from "../net/errors";
import { normalizeUrl, safeFetch, type SafeFetchOptions } from "../net/safeFetch";
import { discoverExistingAgenticSite, resolvePeerNetwork } from "../oaw/existing";
import { HttpError } from "../agentify/service";
import type { Store } from "../store/types";
import { canonicalManifestUrl, externalIdentity, membershipsOf, registryIdFor, removePath, upsertExternalAgent, type UpsertResult } from "./externalAgents";
import { markCardUnavailable, upsertCardAgent } from "./cardAgents";
import { NandaError, createNandaClient, dedupeItems, indexStats, itemIdentity, mapLimit, previewOf, resolveEntry, type ResolvedItem } from "./nanda";

/**
 * AgentMarket source registry + MANUAL synchronization.
 * external source → adapter (SSRF-safe fetch, normalized items) → shared validation → reconcile → agents/{id}.
 * Scheduled sync can later call `sync()` with a system actor; the registry model does not change.
 */

interface AdapterResult {
  reachable: boolean;
  canonicalUrl: string | null;
  sourceHash: string | null;
  error: string | null;
  items: ResolvedItem[];
  /** Registry sources only. */
  stats: { indexEntries: number } | null;
}

interface SourceAdapter {
  kind: AgentSourceKind;
  /** Canonical URL known before any fetch (null when only the fetch can tell, e.g. OAW manifest location). */
  canonical(url: string): string | null;
  test(url: string): Promise<Omit<SourceTestResult, "duplicateOf">>;
  preview(url: string, limit: number): Promise<SourcePreview>;
  fetch(url: string): Promise<AdapterResult>;
}

export interface SourceServiceDeps {
  store: Store;
  fetchOptions?: SafeFetchOptions;
  publicBaseUrl: string;
  now?: () => Date;
  /** NANDA sources require HTTPS (index and downstream). Tests may relax this for a local fixture server. */
  requireHttps?: boolean;
  /** Injectable for 429/Retry-After tests. */
  sleep?: (ms: number) => Promise<void>;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const sourceIdFor = (kind: AgentSourceKind, canonicalUrl: string) => `src-${sha(`${kind}|${canonicalUrl}`).slice(0, 16)}`;
const isCompatible = (i: ResolvedItem) => (i.kind === "oaw" && i.site.manifestValid && i.network.valid) || (i.kind === "card" && i.card.valid);

export function createSourceService(deps: SourceServiceDeps) {
  const { store } = deps;
  const now = () => (deps.now ? deps.now() : new Date()).toISOString();
  const callerOrigin = new URL(deps.publicBaseUrl).origin;
  const discoverOpts = () => ({ fetchOptions: deps.fetchOptions, now, callerOrigin });

  // ---------------- oaw-manifest: a site's agent-manifest.json; each network is one agent ----------------
  async function oawFetch(url: string): Promise<AdapterResult> {
    let page = "";
    let pageUrl = url;
    try {
      const r = await safeFetch(url, { ...deps.fetchOptions, accept: ["application/json", "text/plain", "text/html", "application/xhtml+xml", "application/octet-stream"], maxBytes: 1024 * 1024 });
      pageUrl = r.finalUrl;
      if (r.contentType.includes("html")) page = r.body;
    } catch (e) {
      return { reachable: false, canonicalUrl: null, sourceHash: null, error: e instanceof AgentifyError ? e.message : "The source could not be reached.", items: [], stats: null };
    }
    const site = await discoverExistingAgenticSite(pageUrl, page, discoverOpts(), [url]);
    if (!site) return { reachable: true, canonicalUrl: null, sourceHash: null, error: "No Open Agentic Web agent-manifest.json was found at this source.", items: [], stats: null };
    const loads = await Promise.all(site.networks.map((n) => (n.valid && n.peerUrl ? resolvePeerNetwork(n.peerUrl, discoverOpts()) : Promise.resolve(null))));
    return {
      reachable: true,
      canonicalUrl: canonicalManifestUrl(site.manifestUrl),
      sourceHash: site.manifestSha256,
      error: null,
      items: site.networks.map((network, i) => ({ kind: "oaw" as const, name: network.name, site, network, load: loads[i], nanda: null })),
      stats: null,
    };
  }

  const oawManifest: SourceAdapter = {
    kind: "oaw-manifest",
    canonical: () => null,
    fetch: oawFetch,
    async test(url) {
      const r = await oawFetch(url);
      const agents = r.items.flatMap((i) => {
        if (i.kind !== "oaw") return [];
        const identity = externalIdentity(i.site.manifestUrl, i.network.name, i.network.frontMan);
        return [{
          externalIdentity: identity,
          agentId: registryIdFor(identity),
          name: i.site.networks.length > 1 ? `${i.site.brand} · ${i.network.name}` : i.site.brand,
          network: i.network.name,
          frontMan: i.network.frontMan,
          valid: isCompatible(i),
          available: !!i.load?.ok,
          errors: [...i.site.manifestErrors, ...i.network.errors].slice(0, 10),
          pricing: EXTERNAL_UNSPECIFIED_PRICING,
        }];
      });
      return { reachable: r.reachable, sourceUrl: r.canonicalUrl ?? url, sourceType: "oaw-manifest", sourceHash: r.sourceHash, discovered: agents.length, valid: agents.filter((a) => a.valid).length, invalid: agents.filter((a) => !a.valid).length, error: r.error, agents, registry: null };
    },
    async preview(url) {
      const r = await oawFetch(url);
      return { sourceType: "oaw-manifest", entriesExamined: r.items.length, entriesTotal: r.items.length, agents: r.items.map((i) => ({ ...previewOf(i), protocols: ["open-agentic-web"] })) };
    },
  };

  // ---------------- nanda-registry: the public NANDA Index (discovery layer) ----------------
  const nandaBase = (url: string) => {
    const u = new URL(url);
    return `${u.origin}/`;
  };
  const nandaClient = (url: string) => createNandaClient({ baseUrl: nandaBase(url), fetchOptions: deps.fetchOptions, requireHttps: deps.requireHttps ?? true, sleep: deps.sleep });
  const resolveOpts = () => ({ fetchOptions: deps.fetchOptions, requireHttps: deps.requireHttps ?? true, callerOrigin, now });
  const nandaFail = (e: unknown, url: string): AdapterResult => ({
    reachable: false,
    canonicalUrl: nandaBase(url),
    sourceHash: null,
    error: e instanceof NandaError ? e.message : e instanceof Error ? e.message : "NANDA could not be read.",
    items: [],
    stats: null,
  });

  const nandaRegistry: SourceAdapter = {
    kind: "nanda-registry",
    canonical: (url) => nandaBase(url),
    async test(url) {
      // Index only: counts by entry type. Nothing downstream is fetched, nothing is imported.
      try {
        const idx = await nandaClient(url).listIndex();
        const stats = indexStats(idx.entries, idx.total, idx.pages, idx.rateLimit);
        const supported = stats.enterpriseCatalogs + stats.directAgentCards + stats.otherSupported;
        return {
          reachable: true,
          sourceUrl: nandaBase(url),
          sourceType: "nanda-registry",
          sourceHash: sha(JSON.stringify(idx.entries.map((e) => [e.identifier, e.updatedAt]).sort())),
          discovered: stats.indexEntries,
          valid: supported,
          invalid: stats.unsupported + stats.personalEntries,
          error: idx.malformed ? `${idx.malformed} malformed index entr${idx.malformed === 1 ? "y was" : "ies were"} ignored.` : null,
          agents: [],
          registry: stats,
        };
      } catch (e) {
        const f = nandaFail(e, url);
        return { reachable: false, sourceUrl: nandaBase(url), sourceType: "nanda-registry", sourceHash: null, discovered: 0, valid: 0, invalid: 0, error: f.error, agents: [], registry: null };
      }
    },
    async preview(url, limit) {
      const idx = await nandaClient(url).listIndex();
      // Personal entries are summarized, never listed by name.
      const business = idx.entries.filter((e) => !/:personal:/.test(e.identifier) && e.nanda.resolutionRole !== "personal-agent-card");
      const slice = business.slice(0, limit);
      const items = dedupeItems((await mapLimit(slice, 4, (e) => resolveEntry(e, resolveOpts()))).flat());
      return { sourceType: "nanda-registry", entriesExamined: slice.length, entriesTotal: idx.entries.length, agents: items.map(previewOf) };
    },
    async fetch(url) {
      let idx;
      try {
        idx = await nandaClient(url).listIndex();
      } catch (e) {
        return nandaFail(e, url);
      }
      const items = (await mapLimit(idx.entries, 4, (e) => resolveEntry(e, resolveOpts()))).flat();
      return {
        reachable: true,
        canonicalUrl: nandaBase(url),
        sourceHash: sha(JSON.stringify(idx.entries.map((e) => [e.identifier, e.updatedAt]).sort())),
        error: null,
        items,
        stats: { indexEntries: idx.entries.length },
      };
    },
  };

  const adapters: Partial<Record<AgentSourceKind, SourceAdapter>> = { "oaw-manifest": oawManifest, "nanda-registry": nandaRegistry };

  function adapterFor(kind: unknown): SourceAdapter {
    if (typeof kind !== "string" || !(SUPPORTED_SOURCE_KINDS as string[]).includes(kind)) {
      throw new HttpError(422, "UNSUPPORTED_SOURCE_TYPE", `Source type "${String(kind)}" is not supported yet. Supported: ${SUPPORTED_SOURCE_KINDS.join(", ")}.`);
    }
    return adapters[kind as AgentSourceKind]!;
  }

  function checkUrl(raw: unknown, kind: AgentSourceKind): string {
    if (typeof raw !== "string" || !raw.trim()) throw new HttpError(422, "INVALID_URL", "Enter the source URL.");
    let u: URL;
    try {
      u = normalizeUrl(raw.trim(), deps.fetchOptions?.allowedPorts);
    } catch (e) {
      throw new HttpError(422, e instanceof AgentifyError ? e.code : "INVALID_URL", e instanceof Error ? e.message : "Invalid URL.");
    }
    if (kind === "nanda-registry" && (deps.requireHttps ?? true) && u.protocol !== "https:") throw new HttpError(422, "NOT_HTTPS", "The NANDA Index URL must use HTTPS.");
    return u.href;
  }

  async function test(input: { sourceUrl: unknown; sourceType: unknown }): Promise<SourceTestResult> {
    const adapter = adapterFor(input.sourceType);
    const url = checkUrl(input.sourceUrl, adapter.kind);
    const t = await adapter.test(url);
    const canonical = adapter.canonical(url) ?? (t.reachable && t.discovered ? t.sourceUrl : null);
    const dup = canonical ? await store.sources.get(sourceIdFor(adapter.kind, canonical)) : null;
    return { ...t, duplicateOf: dup?.id ?? null };
  }

  async function preview(input: { sourceUrl: unknown; sourceType: unknown; limit?: unknown }): Promise<SourcePreview> {
    const adapter = adapterFor(input.sourceType);
    const url = checkUrl(input.sourceUrl, adapter.kind);
    const limit = Math.min(Math.max(typeof input.limit === "number" ? input.limit : 20, 1), 50);
    try {
      return await adapter.preview(url, limit);
    } catch (e) {
      throw new HttpError(422, "SOURCE_UNREACHABLE", e instanceof Error ? e.message : "The source could not be read.");
    }
  }

  /** Reconciles a source against the registry. Never deletes records. */
  async function sync(uid: string, id: string): Promise<SyncSummary> {
    const source = await store.sources.get(id);
    if (!source) throw new HttpError(404, "NOT_FOUND", "Source not found.");
    if (!source.enabled) throw new HttpError(409, "SOURCE_DISABLED", "Enable the source before syncing it.");
    const startedAt = now();
    const r = await adapterFor(source.sourceType).fetch(source.sourceUrl);
    const empty = { startedAt, checked: 0, new: 0, changed: 0, unchanged: 0, removed: 0, invalid: 0, unsupported: 0, indexEntries: null, resolved: null, compatible: null, agents: [] as SyncAgentResult[] };

    if (!r.reachable || !r.canonicalUrl) {
      // A failed fetch is not evidence of removal: leave every agent as it is.
      const summary: SyncSummary = { ...empty, status: "failed", finishedAt: now(), error: r.error ?? "The source could not be read." };
      await store.sources.put({ ...source, lastSyncAt: summary.finishedAt, lastSyncStatus: "failed", lastSyncError: summary.error, lastSyncSummary: summary, updatedAt: summary.finishedAt });
      await store.audit.append({ type: "agentSource.synced", actorUid: uid, subjectId: id, detail: { status: "failed", error: summary.error }, at: summary.finishedAt });
      return summary;
    }

    const at = now();
    const results: SyncAgentResult[] = [];
    const seen = new Set<string>();
    let personal = 0;
    let unsupported = 0;
    const items = dedupeItems(r.items);
    for (const item of items) {
      const identity = itemIdentity(item);
      const ingestion = { kind: "source-sync" as const, sourceId: source.id, sourceName: source.name, sourceType: source.sourceType, sourceUrl: source.sourceUrl, nanda: item.nanda ?? null };
      let u: UpsertResult | null = null;
      if (item.kind === "oaw") u = await upsertExternalAgent(store, { site: item.site, network: item.network, load: item.load, ingestion, actorUid: uid }, at);
      else if (item.kind === "card") u = await upsertCardAgent(store, { card: item.card, publisher: item.publisher, ingestion, actorUid: uid, requireHttps: deps.requireHttps ?? true }, at);
      else if (item.kind === "card-unavailable") u = await markCardUnavailable(store, item.protocol, item.cardUrl, ingestion, uid, item.reason, at);
      else if (item.kind === "unsupported") {
        unsupported++;
        if (item.personal) {
          personal++;
          continue; // summarized below; individuals are never listed by name
        }
        results.push({ agentId: null, externalIdentity: item.nanda?.nandaIdentifier ?? "", name: item.name, network: "", classification: "UNSUPPORTED", reason: item.reason });
        continue;
      } else {
        results.push({ agentId: null, externalIdentity: item.nanda.nandaIdentifier, name: item.name, network: "", classification: "INVALID", reason: item.reason });
        continue;
      }
      if (u.agentId) seen.add(u.agentId);
      results.push({
        agentId: u.agentId,
        externalIdentity: identity ?? "",
        name: u.agent?.name ?? item.name,
        network: item.kind === "oaw" ? item.network.name : "",
        classification: u.classification,
        reason: u.reason,
      });
    }
    if (personal) results.push({ agentId: null, externalIdentity: "", name: `${personal} personal agent entries`, network: "", classification: "UNSUPPORTED", reason: "Personal agent entries (individuals' identities) are not imported into the business marketplace." });

    // REMOVED: listed before by this source but not now. Only this source's path is removed.
    const previous = new Set([...source.agentIds, ...(await store.agents.findBySource(source.id)).map((a) => a.id)]);
    for (const prevId of previous) {
      if (seen.has(prevId)) continue;
      const a = await store.agents.get(prevId);
      if (!a || !membershipsOf(a).some((p) => p.type === "agent-source" && p.sourceId === source.id && p.status === "active")) continue;
      const after = await removePath(store, a, { type: "agent-source", sourceId: source.id }, at, "No longer listed by any source.");
      const other = after.sourceStatus === "active" ? " Still listed through another path." : "";
      results.push({ agentId: a.id, externalIdentity: a.externalIdentityKey ?? "", name: a.name, network: a.oaw?.networkName ?? "", classification: "REMOVED", reason: `No longer listed by this source.${other}` });
    }

    const count = (c: SyncAgentResult["classification"]) => results.filter((x) => x.classification === c).length;
    const resolvedItems = items.filter((i) => itemIdentity(i));
    const summary: SyncSummary = {
      status: count("INVALID") ? "partial" : "success",
      startedAt,
      finishedAt: now(),
      checked: resolvedItems.length,
      new: count("NEW"),
      changed: count("CHANGED"),
      unchanged: count("UNCHANGED"),
      removed: count("REMOVED"),
      invalid: count("INVALID"),
      unsupported,
      indexEntries: r.stats?.indexEntries ?? null,
      resolved: r.stats ? resolvedItems.length : null,
      compatible: r.stats ? items.filter(isCompatible).length : null,
      error: null,
      agents: results,
    };
    await store.sources.put({
      ...source,
      sourceUrl: r.canonicalUrl,
      lastSyncAt: summary.finishedAt,
      lastSuccessfulSyncAt: summary.finishedAt,
      lastSyncStatus: summary.status,
      lastSyncError: summary.invalid ? `${summary.invalid} agent(s) failed validation or were unavailable.` : null,
      discoveredAgentCount: r.stats ? r.stats.indexEntries : r.items.length,
      importedAgentCount: summary.new + summary.changed + summary.unchanged,
      invalidAgentCount: summary.invalid,
      sourceHash: r.sourceHash,
      agentIds: [...seen],
      lastSyncSummary: summary,
      updatedAt: summary.finishedAt,
    });
    await store.audit.append({
      type: "agentSource.synced",
      actorUid: uid,
      subjectId: id,
      detail: { status: summary.status, new: summary.new, changed: summary.changed, unchanged: summary.unchanged, removed: summary.removed, invalid: summary.invalid, unsupported: summary.unsupported },
      at: summary.finishedAt,
    });
    return summary;
  }

  return {
    test,
    preview,
    sync,

    async list(): Promise<AgentSource[]> {
      return store.sources.list();
    },

    async disabledIds(): Promise<Set<string>> {
      return new Set((await store.sources.list()).filter((x) => !x.enabled).map((x) => x.id));
    },

    /** Tests server-side, rejects duplicates, creates the source and runs its initial import (compatible agents only). */
    async add(uid: string, input: { name: unknown; description?: unknown; sourceUrl: unknown; sourceType: unknown }): Promise<{ source: AgentSource; sync: SyncSummary }> {
      const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
      if (!name) throw new HttpError(422, "INVALID_NAME", "Enter a source name.");
      const t = await test(input);
      if (!t.reachable) throw new HttpError(422, "SOURCE_UNREACHABLE", t.error ?? "The source could not be reached.");
      if (!t.discovered) throw new HttpError(422, "NO_AGENTS", t.error ?? "No agents were found at this source.");
      if (t.duplicateOf) throw new HttpError(409, "DUPLICATE_SOURCE", "This source is already registered.");
      const at = now();
      const source: AgentSource = {
        id: sourceIdFor(t.sourceType, t.sourceUrl),
        name,
        description: typeof input.description === "string" ? input.description.replace(/\s+/g, " ").trim().slice(0, 300) : "",
        sourceType: t.sourceType,
        sourceUrl: t.sourceUrl,
        enabled: true,
        syncMode: "manual",
        createdAt: at,
        createdBy: uid,
        updatedAt: at,
        lastSyncAt: null,
        lastSuccessfulSyncAt: null,
        lastSyncStatus: "never",
        lastSyncError: null,
        discoveredAgentCount: t.discovered,
        importedAgentCount: 0,
        invalidAgentCount: t.invalid,
        sourceHash: t.sourceHash,
        agentIds: [],
        lastSyncSummary: null,
      };
      await store.sources.put(source);
      await store.audit.append({ type: "agentSource.added", actorUid: uid, subjectId: source.id, detail: { sourceUrl: source.sourceUrl, sourceType: source.sourceType }, at });
      const summary = await sync(uid, source.id);
      return { source: (await store.sources.get(source.id))!, sync: summary };
    },

    async setEnabled(uid: string, id: string, enabled: boolean): Promise<AgentSource> {
      const source = await store.sources.get(id);
      if (!source) throw new HttpError(404, "NOT_FOUND", "Source not found.");
      if (source.createdBy !== uid) throw new HttpError(403, "FORBIDDEN", "Only the account that added this source can change it.");
      const updated = { ...source, enabled, updatedAt: now() };
      await store.sources.put(updated);
      await store.audit.append({ type: enabled ? "agentSource.enabled" : "agentSource.disabled", actorUid: uid, subjectId: id, detail: {}, at: updated.updatedAt });
      return updated;
    },
  };
}

export type SourceService = ReturnType<typeof createSourceService>;
