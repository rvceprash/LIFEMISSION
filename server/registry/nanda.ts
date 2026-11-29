import { createHash } from "node:crypto";
import type { ExistingAgenticSite, ExistingNetwork, ExternalCardRecord, NandaPathInfo, PeerResolution } from "../../shared/agentify";
import type { NandaIndexStats, PreviewAgent } from "../../shared/sources";
import { AgentifyError } from "../net/errors";
import { safeFetch, type SafeFetchOptions } from "../net/safeFetch";
import { discoverExistingAgenticSite, resolvePeerNetwork } from "../oaw/existing";
import { cardIdentity, externalIdentity, registryIdFor } from "./externalAgents";

/**
 * NANDA Index (https://api.nandaindex.org) — a DISCOVERY layer, not a runtime:
 *   NANDA index entry → AI Catalog / A2A agent card / MCP server card / OAW manifest → agent → runtime.
 * Public, unauthenticated reads only; no write/auth token exists in this code. Every request goes
 * through safeFetch (URL validation, SSRF policy, DNS pinning, timeout, size cap, safe redirects).
 */

const MT = {
  catalog: "application/ai-catalog+json",
  a2a: "application/a2a-agent-card+json",
  mcp: "application/mcp-server-card+json",
};
const JSON_ACCEPT = ["application/json", MT.catalog, MT.a2a, MT.mcp, "text/plain"];
const MAX_CATALOG_ENTRIES = 100;
const MAX_DEPTH = 2;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 300) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

export class NandaError extends Error {
  constructor(readonly code: "RATE_LIMITED" | "MALFORMED" | "UNREACHABLE" | "NOT_HTTPS", message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------------------------------------
// Index entries
// ---------------------------------------------------------------------------------------------

export interface NandaIndexEntry {
  identifier: string;
  displayName: string;
  type: string;
  url: string | null;
  description: string;
  tags: string[];
  updatedAt: string | null;
  publisher: { identifier: string; displayName: string; identityType: string } | null;
  nanda: { resolutionRole: string | null; preferredDiscovery: string | null; status: string | null; domain: string | null; domainVerified: boolean | null };
}

/** Normalizes one raw entry; returns null when it is not a usable index entry (malformed). */
export function normalizeEntry(raw: unknown): NandaIndexEntry | null {
  if (!isObj(raw)) return null;
  const identifier = typeof raw.identifier === "string" ? raw.identifier.trim().slice(0, 500) : "";
  const type = str(raw.type ?? raw.mediaType, 120);
  if (!identifier || !type) return null;
  const ext = isObj(raw.extensions) && isObj(raw.extensions["org.projectnanda"]) ? (raw.extensions["org.projectnanda"] as Record<string, unknown>) : {};
  const pub = isObj(raw.publisher) ? raw.publisher : null;
  return {
    identifier, // preserved exactly (URNs are case-sensitive identifiers)
    displayName: str(raw.displayName, 160) || identifier,
    type,
    url: typeof raw.url === "string" && raw.url.trim() ? raw.url.trim() : null,
    description: str(raw.description, 600),
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t) => typeof t === "string").slice(0, 20).map((t) => str(t, 60)) : [],
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    publisher: pub ? { identifier: str(pub.identifier, 200), displayName: str(pub.displayName, 160), identityType: str(pub.identityType, 40) } : null,
    nanda: {
      resolutionRole: str(ext.resolutionRole, 60) || null,
      preferredDiscovery: str(ext.preferredDiscovery, 60) || null,
      status: str(ext.status, 40) || null,
      domain: str(ext.domain, 200) || null,
      domainVerified: typeof ext.domainVerified === "boolean" ? ext.domainVerified : null,
    },
  };
}

export type EntryClass = "catalog" | "a2a-card" | "mcp-card" | "oaw-manifest" | "personal" | "unsupported";

/** What an entry is, before any downstream fetch. Personal agents (an individual's identity) are not imported. */
export function classifyEntry(e: NandaIndexEntry): { cls: EntryClass; reason: string } {
  if (e.nanda.resolutionRole === "personal-agent-card" || /:personal:/.test(e.identifier)) {
    return { cls: "personal", reason: "Personal agent entry (an individual's identity); not imported into the business marketplace." };
  }
  if (e.type === MT.catalog) return e.url ? { cls: "catalog", reason: "" } : { cls: "unsupported", reason: "AI Catalog entry without a catalog URL." };
  if (e.type.includes("agent-manifest") || (e.url && /\/agent-manifest\.json(\?|$)/.test(e.url))) return { cls: "oaw-manifest", reason: "" };
  if (e.type === MT.a2a) {
    return e.url ? { cls: "a2a-card", reason: "" } : { cls: "unsupported", reason: `No agent-card URL (discovery via ${e.nanda.preferredDiscovery ?? "another mechanism"}, which is not supported yet).` };
  }
  if (e.type === MT.mcp) return e.url ? { cls: "mcp-card", reason: "" } : { cls: "unsupported", reason: "MCP server card entry without a URL." };
  return { cls: "unsupported", reason: `Unsupported media type ${e.type}.` };
}

export function indexStats(entries: NandaIndexEntry[], total: number | null, pages: number, rateLimit: NandaIndexStats["rateLimit"]): NandaIndexStats {
  const c = entries.map((e) => classifyEntry(e).cls);
  const n = (k: EntryClass) => c.filter((x) => x === k).length;
  return {
    indexEntries: entries.length,
    totalReported: total,
    pages,
    enterpriseCatalogs: n("catalog"),
    directAgentCards: n("a2a-card"),
    otherSupported: n("mcp-card") + n("oaw-manifest"),
    personalEntries: n("personal"),
    unsupported: n("unsupported"),
    rateLimit,
  };
}

// ---------------------------------------------------------------------------------------------
// Client (public reads; 429/Retry-After aware). Also the future LifeMission discovery provider.
// ---------------------------------------------------------------------------------------------

export interface NandaClientOptions {
  baseUrl: string;
  fetchOptions?: SafeFetchOptions;
  requireHttps?: boolean;
  pageSize?: number;
  maxEntries?: number;
  /** Longest Retry-After we are willing to wait before giving up (seconds). */
  maxRetryAfterSeconds?: number;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Discovery provider contract, so LifeMission can later fall back to NANDA search (not wired yet). */
export interface ExternalDiscoveryProvider {
  readonly name: string;
  search(q: string): Promise<NandaIndexEntry[]>;
  agenticSearch(q: string, limit?: number): Promise<NandaIndexEntry[]>;
}

export function createNandaClient(o: NandaClientOptions) {
  const base = new URL(o.baseUrl);
  if ((o.requireHttps ?? true) && base.protocol !== "https:") throw new NandaError("NOT_HTTPS", "The NANDA Index URL must use HTTPS.");
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const pageSize = Math.min(Math.max(o.pageSize ?? 500, 1), 500);

  async function getJson(path: string, params: Record<string, string | number>) {
    const u = new URL(path, base);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await safeFetch(u.toString(), { ...o.fetchOptions, accept: JSON_ACCEPT, maxBytes: 5 * 1024 * 1024, maxRedirects: 2 });
        if ((o.requireHttps ?? true) && new URL(r.finalUrl).protocol !== "https:") throw new NandaError("NOT_HTTPS", "NANDA redirected to a non-HTTPS URL.");
        let json: unknown;
        try {
          json = JSON.parse(r.body);
        } catch {
          throw new NandaError("MALFORMED", "NANDA returned a response that is not JSON.");
        }
        return { json, headers: r.headers };
      } catch (e) {
        if (e instanceof AgentifyError && (e.status === 429 || e.status === 503)) {
          const wait = e.retryAfterSeconds ?? 2;
          if (attempt < (o.maxRetries ?? 2) && wait <= (o.maxRetryAfterSeconds ?? 10)) {
            await sleep(wait * 1000);
            continue;
          }
          throw new NandaError("RATE_LIMITED", `NANDA rate limit reached; retry after ${wait}s.`);
        }
        if (e instanceof NandaError) throw e;
        throw new NandaError("UNREACHABLE", e instanceof AgentifyError ? e.message : "NANDA could not be reached.");
      }
    }
  }

  const num = (v: string | undefined) => (v !== undefined && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
  const listFrom = (json: unknown) => (Array.isArray(json) ? json : isObj(json) && Array.isArray(json.results) ? json.results : isObj(json) && Array.isArray(json.entries) ? json.entries : null);

  return {
    /** Reads the whole public index, paginating with limit/offset and X-Total-Count. */
    async listIndex() {
      const entries: NandaIndexEntry[] = [];
      let offset = 0;
      let pages = 0;
      let total: number | null = null;
      let malformed = 0;
      let rateLimit: NandaIndexStats["rateLimit"] = null;
      const max = o.maxEntries ?? 5000;
      for (;;) {
        const { json, headers } = await getJson("/api/v1/index", { limit: pageSize, offset });
        pages++;
        if (!Array.isArray(json)) throw new NandaError("MALFORMED", "NANDA index response is not a list of entries.");
        total = num(headers["x-total-count"]) ?? total;
        rateLimit = { limit: num(headers["x-ratelimit-limit"]), remaining: num(headers["x-ratelimit-remaining"]), resetSeconds: num(headers["x-ratelimit-reset"]) };
        for (const raw of json) {
          const e = normalizeEntry(raw);
          if (e) entries.push(e);
          else malformed++;
        }
        offset += json.length;
        if (!json.length || entries.length >= max) break;
        if (total !== null ? offset >= total : json.length < pageSize) break;
      }
      // Same identifier listed twice across pages: keep the first.
      const seen = new Set<string>();
      const unique = entries.filter((e) => (seen.has(e.identifier) ? false : (seen.add(e.identifier), true)));
      return { entries: unique.slice(0, max), total, pages, malformed, rateLimit };
    },

    provider(): ExternalDiscoveryProvider {
      return {
        name: "nanda",
        search: async (q) => (listFrom((await getJson("/api/v1/search", { q: q.slice(0, 200) })).json) ?? []).map(normalizeEntry).filter((e): e is NandaIndexEntry => !!e),
        agenticSearch: async (q, limit = 10) =>
          (listFrom((await getJson("/api/v1/agentic-search", { q: q.slice(0, 200), limit: Math.min(Math.max(limit, 1), 50) })).json) ?? [])
            .map(normalizeEntry)
            .filter((e): e is NandaIndexEntry => !!e),
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Card validation (structural; the runtime is never invoked)
// ---------------------------------------------------------------------------------------------

const httpUrl = (v: unknown) => {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
};

/** Protocol from the card's own content (A2A 0.3 `url`, A2A 1.0 `supportedInterfaces`, MCP `transport`/`remotes`). */
export function detectProtocol(c: Record<string, unknown>): "a2a" | "mcp" | null {
  const schema = typeof c.$schema === "string" ? c.$schema : "";
  if (Array.isArray(c.remotes) || isObj(c.transport) || /modelcontextprotocol|server\.schema/i.test(schema) || c.protocol === "mcp") return "mcp";
  if (Array.isArray(c.supportedInterfaces) || Array.isArray(c.additionalInterfaces) || (Array.isArray(c.skills) && (Array.isArray(c.defaultInputModes) || typeof c.url === "string"))) return "a2a";
  return null;
}

const firstUrl = (list: unknown) => (Array.isArray(list) ? list.filter(isObj).map((x) => httpUrl(x.url)).find(Boolean) ?? null : null);

export function parseCard(declared: "a2a" | "mcp", cardUrl: string, body: string, at: string): ExternalCardRecord {
  const errors: string[] = [];
  const warnings: string[] = [];
  let j: unknown;
  try {
    j = JSON.parse(body);
  } catch {
    j = null;
  }
  const c = isObj(j) ? j : {};
  // Truthful classification: the card's content decides the protocol, not the label it was listed under.
  const detected = detectProtocol(c);
  const protocol = detected ?? declared;
  if (detected && detected !== declared) warnings.push(`Listed as ${declared.toUpperCase()}, but the card is an ${detected.toUpperCase()} document.`);
  if (!isObj(j)) errors.push("Card is not a JSON object.");
  const name = str(c.name, 160);
  if (!name) errors.push("Card has no name.");
  let endpoint: string | null;
  let auth: string[] = [];
  let skills: ExternalCardRecord["skills"] = [];
  const a2aExtra: Pick<ExternalCardRecord, "interfaces" | "protocolVersion" | "authRequired" | "inputModes"> = {};
  if (protocol === "a2a") {
    // A2A 0.3: top-level url. A2A 1.0: supportedInterfaces[].url (also additionalInterfaces).
    endpoint = httpUrl(c.url) ?? firstUrl(c.supportedInterfaces) ?? firstUrl(c.additionalInterfaces);
    if (!endpoint) errors.push("A2A agent card declares no runtime endpoint (url or supportedInterfaces[].url).");
    if (!str(c.version, 40)) warnings.push("A2A agent card has no version.");
    if (c.skills !== undefined && !Array.isArray(c.skills)) errors.push("A2A agent card skills must be a list.");
    skills = (Array.isArray(c.skills) ? c.skills : []).filter(isObj).slice(0, 50).map((s) => ({ id: str(s.id, 80), name: str(s.name, 120), description: str(s.description, 300) }));
    const a = isObj(c.authentication) ? c.authentication : null;
    auth = [...(a && Array.isArray(a.schemes) ? a.schemes.map((x) => str(x, 40)) : []), ...(isObj(c.securitySchemes) ? Object.keys(c.securitySchemes).map((x) => str(x, 40)) : [])];
    const legacy = a && Array.isArray(a.schemes) ? a.schemes.map((x) => str(x, 40).toLowerCase()).filter((x) => x && x !== "none" && x !== "public") : [];
    const required = (v: unknown) => Array.isArray(v) && v.some((r) => isObj(r) && Object.keys(r).length > 0);
    a2aExtra.authRequired = required(c.security) || required(c.securityRequirements) || legacy.length > 0;
    a2aExtra.protocolVersion = str(c.protocolVersion, 20) || null;
    a2aExtra.inputModes = Array.isArray(c.defaultInputModes) ? c.defaultInputModes.filter((m) => typeof m === "string").slice(0, 20).map((m) => str(m, 80)) : [];
    const ifaces: NonNullable<ExternalCardRecord["interfaces"]> = [];
    for (const list of [c.supportedInterfaces, c.additionalInterfaces]) {
      for (const i of Array.isArray(list) ? list.filter(isObj) : []) {
        const u = httpUrl(i.url);
        if (u) ifaces.push({ url: u, binding: str(i.protocolBinding ?? i.transport ?? i.protocol, 60) || "JSONRPC", version: str(i.protocolVersion ?? i.version, 20) || a2aExtra.protocolVersion });
      }
    }
    // A2A 0.3: the top-level url speaks preferredTransport (default JSONRPC) at protocolVersion.
    const top = httpUrl(c.url);
    if (top && !ifaces.some((i) => i.url === top && i.version === a2aExtra.protocolVersion)) {
      ifaces.push({ url: top, binding: str(c.preferredTransport, 60) || "JSONRPC", version: a2aExtra.protocolVersion });
    }
    a2aExtra.interfaces = ifaces.slice(0, 10);
  } else {
    const t = isObj(c.transport) ? c.transport : null;
    // MCP server card: transport.url; MCP registry server.json: remotes[].url.
    endpoint = httpUrl(t?.url) ?? firstUrl(c.remotes) ?? httpUrl(c.url) ?? httpUrl(c.endpoint);
    if (!endpoint) errors.push("MCP server card declares no endpoint (transport.url or remotes[].url).");
    if (c.protocol !== undefined && c.protocol !== "mcp") warnings.push(`MCP server card declares protocol "${str(c.protocol, 20)}".`);
    const a = isObj(c.authentication) ? c.authentication : null;
    auth = a ? [str(a.type, 40)].filter(Boolean) : [];
    skills = (Array.isArray(c.tools) ? c.tools : []).filter(isObj).slice(0, 50).map((s) => ({ id: str(s.name, 80), name: str(s.name, 120), description: str(s.description, 300) }));
  }
  const p = isObj(c.provider) ? c.provider : null;
  return {
    protocol,
    cardUrl,
    endpoint,
    name: name || "(unnamed)",
    description: str(c.description, 600),
    version: str(c.version, 40) || null,
    provider: p ? { organization: str(p.organization, 160) || null, url: httpUrl(p.url) } : null,
    skills,
    authentication: auth.filter(Boolean),
    ...a2aExtra,
    endpointCheck: null,
    valid: errors.length === 0,
    errors,
    warnings,
    sha256: sha256(body),
    fetchedAt: at,
  };
}

/** Versions/bindings the A2A adapter implements (from the official specification). */
export const A2A_SUPPORTED = { binding: "JSONRPC", versions: ["1.0", "0.3"] as const };
export const a2aMajorMinor = (v: string | null | undefined) => {
  const m = String(v ?? "").match(/^(\d+)\.(\d+)/);
  return m ? `${Number(m[1])}.${Number(m[2])}` : null;
};

/** Picks the interface the adapter will use: JSON-RPC, preferring 1.0, then 0.3. Never guesses a version. */
export function selectA2AInterface(card: Pick<ExternalCardRecord, "interfaces">, requireHttps = true): { iface: { url: string; binding: string; version: string } | null; reason: string } {
  const list = card.interfaces ?? [];
  if (!list.length) return { iface: null, reason: "The card declares no invocation interface." };
  const jsonrpc = list.filter((i) => i.binding.toUpperCase() === A2A_SUPPORTED.binding);
  if (!jsonrpc.length) return { iface: null, reason: `Only unsupported bindings are advertised (${[...new Set(list.map((i) => i.binding))].join(", ")}); the adapter implements JSON-RPC.` };
  for (const v of A2A_SUPPORTED.versions) {
    const hit = jsonrpc.find((i) => a2aMajorMinor(i.version) === v && (!requireHttps || i.url.startsWith("https://")));
    if (hit) return { iface: { url: hit.url, binding: "JSONRPC", version: v }, reason: "" };
  }
  const versions = [...new Set(jsonrpc.map((i) => i.version ?? "undeclared"))].join(", ");
  if (requireHttps && jsonrpc.every((i) => !i.url.startsWith("https://"))) return { iface: null, reason: "The JSON-RPC endpoint is not HTTPS." };
  return { iface: null, reason: `Unsupported or undeclared A2A version (${versions}); the adapter implements ${A2A_SUPPORTED.versions.join(" and ")}.` };
}

/** Any HTTP response (even 404/405) proves the endpoint host is reachable; network failure does not. */
export async function probeEndpoint(url: string, o: Pick<ResolveOptions, "fetchOptions" | "now">): Promise<NonNullable<ExternalCardRecord["endpointCheck"]>> {
  try {
    const r = await safeFetch(url, { ...o.fetchOptions, accept: ["application/json", "text/", "application/"], maxBytes: 64 * 1024, maxRedirects: 2, timeoutMs: Math.min(o.fetchOptions?.timeoutMs ?? 6000, 6000) });
    return { reachable: true, httpStatus: r.status, checkedAt: o.now(), error: null };
  } catch (e) {
    if (e instanceof AgentifyError && (e.code === "HTTP_ERROR" || e.code === "NOT_HTML" || e.code === "TOO_LARGE" || e.code === "TOO_MANY_REDIRECTS")) {
      return { reachable: true, httpStatus: e.status ?? null, checkedAt: o.now(), error: null };
    }
    return { reachable: false, httpStatus: null, checkedAt: o.now(), error: e instanceof AgentifyError ? e.code : "UNREACHABLE" };
  }
}

// ---------------------------------------------------------------------------------------------
// Resolution: index entry → downstream discovery → normalized items
// ---------------------------------------------------------------------------------------------

export type ResolvedItem =
  | { kind: "oaw"; name: string; site: ExistingAgenticSite; network: ExistingNetwork; load: PeerResolution | null; nanda: NandaPathInfo | null }
  | { kind: "card"; name: string; card: ExternalCardRecord; publisher: NandaIndexEntry["publisher"]; nanda: NandaPathInfo }
  | { kind: "card-unavailable"; name: string; protocol: "a2a" | "mcp"; cardUrl: string; reason: string; nanda: NandaPathInfo }
  | { kind: "unsupported"; name: string; reason: string; nanda: NandaPathInfo | null; personal?: boolean }
  | { kind: "invalid"; name: string; reason: string; nanda: NandaPathInfo };

export const itemIdentity = (i: ResolvedItem): string | null =>
  i.kind === "oaw" ? externalIdentity(i.site.manifestUrl, i.network.name, i.network.frontMan)
  : i.kind === "card" ? cardIdentity(i.card.protocol, i.card.cardUrl)
  : i.kind === "card-unavailable" ? cardIdentity(i.protocol, i.cardUrl)
  : null;

export interface ResolveOptions {
  fetchOptions?: SafeFetchOptions;
  requireHttps?: boolean;
  callerOrigin?: string;
  now: () => string;
}

function pathInfo(root: NandaIndexEntry, e: NandaIndexEntry, catalogUrl: string | null, cardUrl: string | null): NandaPathInfo {
  return {
    nandaIdentifier: root.identifier,
    entryIdentifier: e.identifier === root.identifier ? null : e.identifier,
    publisher: e.publisher ?? root.publisher,
    domain: root.nanda.domain,
    domainVerified: root.nanda.domainVerified,
    indexStatus: root.nanda.status,
    catalogUrl,
    agentCardUrl: cardUrl,
    mediaType: e.type,
  };
}

async function fetchDoc(url: string, o: ResolveOptions, accept: string[], maxBytes: number) {
  if ((o.requireHttps ?? true) && new URL(url).protocol !== "https:") throw new AgentifyError("UNSUPPORTED_SCHEME", "Downstream discovery URL is not HTTPS.");
  const r = await safeFetch(url, { ...o.fetchOptions, accept, maxBytes, maxRedirects: 2 });
  if ((o.requireHttps ?? true) && new URL(r.finalUrl).protocol !== "https:") throw new AgentifyError("UNSUPPORTED_SCHEME", "Redirected to a non-HTTPS URL.");
  return r;
}

const errMsg = (e: unknown) => (e instanceof AgentifyError ? e.message : e instanceof Error ? e.message : "Request failed.");

/** Resolves one index entry (and nested catalogs) into normalized items. Never throws. */
export async function resolveEntry(root: NandaIndexEntry, o: ResolveOptions, e: NandaIndexEntry = root, catalogUrl: string | null = null, depth = 0): Promise<ResolvedItem[]> {
  const { cls, reason } = classifyEntry(e);
  const info = (card: string | null) => pathInfo(root, e, catalogUrl, card);
  if (cls === "personal") return [{ kind: "unsupported", name: e.displayName, reason, nanda: info(null), personal: true }];
  if (cls === "unsupported") return [{ kind: "unsupported", name: e.displayName, reason, nanda: info(null) }];
  const url = e.url!;
  try {
    new URL(url);
  } catch {
    return [{ kind: "invalid", name: e.displayName, reason: "Entry URL is not a valid URL.", nanda: info(null) }];
  }

  if (cls === "catalog") {
    if (depth >= MAX_DEPTH) return [{ kind: "unsupported", name: e.displayName, reason: "Catalog nesting is deeper than supported.", nanda: info(null) }];
    let doc: unknown;
    try {
      doc = JSON.parse((await fetchDoc(url, o, JSON_ACCEPT, 1024 * 1024)).body);
    } catch (err) {
      return [{ kind: "invalid", name: e.displayName, reason: `Publisher catalog unavailable: ${errMsg(err)}`, nanda: info(null) }];
    }
    const list = isObj(doc) && Array.isArray(doc.entries) ? doc.entries : null;
    if (!list) return [{ kind: "invalid", name: e.displayName, reason: "Publisher catalog is not an AI Catalog document (no entries list).", nanda: info(null) }];
    const out: ResolvedItem[] = [];
    for (const raw of list.slice(0, MAX_CATALOG_ENTRIES)) {
      // A catalog entry without its own publisher inherits the NANDA index entry's publisher (registry
      // evidence), not the catalog's self-declared host.
      const child = normalizeEntry(raw);
      if (!child) continue;
      out.push(...(await resolveEntry(root, o, child, url, depth + 1)));
    }
    return out.length ? out : [{ kind: "invalid", name: e.displayName, reason: "Publisher catalog lists no usable entries.", nanda: info(null) }];
  }

  if (cls === "a2a-card" || cls === "mcp-card") {
    const protocol = cls === "a2a-card" ? "a2a" : "mcp";
    try {
      const r = await fetchDoc(url, o, JSON_ACCEPT, 256 * 1024);
      const card = parseCard(protocol, r.finalUrl.split("#")[0], r.body, o.now());
      // Reachability of the declared endpoint for cards our A2A adapter could call (no invocation).
      const target = card.protocol === "a2a" ? selectA2AInterface(card, o.requireHttps ?? true).iface : null;
      if (card.valid && target) card.endpointCheck = await probeEndpoint(target.url, o);
      return [{ kind: "card", name: card.name, card, publisher: e.publisher ?? root.publisher, nanda: info(card.cardUrl) }];
    } catch (err) {
      return [{ kind: "card-unavailable", name: e.displayName, protocol, cardUrl: url, reason: `Agent card unavailable: ${errMsg(err)}`, nanda: info(url) }];
    }
  }

  // OAW manifest: the existing Open Agentic Web pipeline, unchanged.
  if ((o.requireHttps ?? true) && new URL(url).protocol !== "https:") return [{ kind: "invalid", name: e.displayName, reason: "OAW manifest URL is not HTTPS.", nanda: info(null) }];
  const opts = { fetchOptions: o.fetchOptions, now: o.now, callerOrigin: o.callerOrigin };
  const site = await discoverExistingAgenticSite(url, "", opts);
  if (!site) return [{ kind: "invalid", name: e.displayName, reason: "No agent-manifest.json at the entry URL.", nanda: info(null) }];
  const loads = await Promise.all(site.networks.map((n) => (n.valid && n.peerUrl ? resolvePeerNetwork(n.peerUrl, opts) : Promise.resolve(null))));
  return site.networks.map((network, i) => ({ kind: "oaw" as const, name: network.name, site, network, load: loads[i], nanda: info(site.manifestUrl) }));
}

/** Runs `fn` over items with a small concurrency limit (rate-limit friendly for downstream hosts). */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** Dedupe items that resolve to the same canonical identity (e.g. listed directly and in a catalog). */
export function dedupeItems(items: ResolvedItem[]): ResolvedItem[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const id = itemIdentity(i);
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function previewOf(i: ResolvedItem): PreviewAgent {
  const id = itemIdentity(i);
  const base = { externalIdentity: id, agentId: id ? registryIdFor(id) : null, name: i.name, nandaIdentifier: i.nanda?.nandaIdentifier ?? null, publisher: i.nanda?.publisher?.displayName ?? null };
  switch (i.kind) {
    case "oaw":
      return { ...base, protocols: ["open-agentic-web", "nanda"], cardUrl: i.site.manifestUrl, status: i.site.manifestValid && i.network.valid ? "compatible" : "invalid", available: !!i.load?.ok, executionSupported: true, reason: i.network.errors[0] ?? "Open Agentic Web network." };
    case "card":
      return { ...base, protocols: [i.card.protocol, "nanda"], cardUrl: i.card.cardUrl, status: i.card.valid ? "compatible" : "invalid", available: true, executionSupported: false, reason: i.card.valid ? `${i.card.protocol.toUpperCase()} card validated · execution adapter not supported` : i.card.errors[0] };
    case "card-unavailable":
      return { ...base, protocols: [i.protocol, "nanda"], cardUrl: i.cardUrl, status: "invalid", available: false, executionSupported: false, reason: i.reason };
    default:
      return { ...base, protocols: ["nanda"], cardUrl: null, status: i.kind === "invalid" ? "invalid" : "unsupported", available: null, executionSupported: false, reason: i.reason };
  }
}
