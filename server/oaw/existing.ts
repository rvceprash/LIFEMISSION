import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import { AgentNetwork, validateNetwork } from "../vendor/oaw/kernel.js";
import { parseHocon } from "../vendor/oaw/hocon.js";
import { safeFetch, type SafeFetchOptions } from "../net/safeFetch";
import type { CapabilityMode, ExistingAgenticSite, ExistingNetwork, ExistingSiteTool, PeerResolution } from "../../shared/agentify";

/**
 * Existing-agentic-site discovery (Open Agentic Web MVP Profile 0.3, §3.2–3.3).
 *
 * Before Agentify generates anything, it checks whether the website ALREADY publishes its
 * own agent-manifest.json. If it does, the site's own identity, networks, peers, actions and
 * runtime are read and validated, and nothing is generated or re-hosted.
 *
 * Safety: every request goes through safeFetch (SSRF policy, DNS pinning, size/time limits,
 * no credentials). Published JavaScript (action modules, bridges) is fetched as TEXT and
 * scanned for declarations only; it is never executed. All site text is untrusted data.
 */

const JSON_TYPES = ["application/json", "text/plain", "application/octet-stream", "application/hocon"];
const JS_TYPES = ["application/javascript", "text/javascript", "application/x-javascript", "application/ecmascript", "text/plain"];
const MAX_PROBES = 5;
const MAX_NETWORKS = 5;
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,79}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 300): string =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
const strOrNull = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? str(v, max) : null);
const boolOrNull = (v: unknown) => (typeof v === "boolean" ? v : null);
const strList = (v: unknown, max = 50, len = 300) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, max).map((x) => str(x, len)) : []);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const dirOf = (u: URL) => new URL(u.pathname.slice(0, u.pathname.lastIndexOf("/") + 1), u.origin);

/** Spec effect → LifeMission mode. Unknown effects are treated as the strictest mode. */
export function modeForEffect(effect: ExistingSiteTool["effect"]): CapabilityMode {
  return effect === "read" ? "read" : effect === "write" ? "action" : "transaction";
}

/**
 * Candidate site bases, nearest first: the page's own directory, then each ancestor up to the
 * origin root (a site served from a sub-path such as GitHub Pages publishes its manifest there,
 * not at the origin root). Same-origin <link rel="agent-manifest"> / links to agent-manifest.json
 * are tried last.
 */
export function manifestCandidates(pageUrl: string, html = "", extraUrls: string[] = []): string[] {
  const out: string[] = [];
  const add = (u: URL) => {
    const href = u.href.split(/[?#]/)[0];
    if (!out.includes(href)) out.push(href);
  };
  for (const raw of [pageUrl, ...extraUrls]) {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    let dir = dirOf(u);
    for (;;) {
      add(new URL("agent-manifest.json", dir));
      if (dir.pathname === "/") break;
      dir = new URL("..", dir);
    }
  }
  if (html) {
    const $ = cheerio.load(html);
    const origin = new URL(pageUrl).origin;
    $('link[rel~="agent-manifest"][href], a[href$="agent-manifest.json"]').each((_i, el) => {
      try {
        const u = new URL(String($(el).attr("href")), pageUrl);
        if (u.origin === origin) add(u);
      } catch {
        /* ignore */
      }
    });
  }
  return out.slice(0, MAX_PROBES + 3);
}

/**
 * Static scan of an action module for `actions.register({ name, description, effect, availability, callerOrigins })`.
 * Text only — the module is never evaluated.
 */
export function parseActionModule(source: string): { name: string; description: string; effect: ExistingSiteTool["effect"]; availability: string; callerOrigins: string[] }[] {
  const STRING = `(?:"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)'|\`((?:[^\`\\\\]|\\\\.)*)\`)`;
  const field = (chunk: string, key: string) => {
    const m = chunk.match(new RegExp(`\\b${key}\\s*:\\s*${STRING}`));
    return m ? (m[1] ?? m[2] ?? m[3] ?? "").replace(/\\(.)/g, "$1") : null;
  };
  const out: ReturnType<typeof parseActionModule> = [];
  const chunks = source.split(/\.register\s*\(\s*\{/).slice(1);
  for (const chunk of chunks.slice(0, 100)) {
    const name = field(chunk, "name");
    if (!name || !TOOL_NAME.test(name) || out.some((t) => t.name === name)) continue;
    const effect = field(chunk, "effect");
    const origins = chunk.match(/\bcallerOrigins\s*:\s*\[([^\]]*)\]/)?.[1] ?? "";
    out.push({
      name,
      description: str(field(chunk, "description") ?? "", 400),
      effect: effect === "read" || effect === "write" || effect === "irreversible" ? effect : "unknown",
      availability: field(chunk, "availability") ?? "local-only",
      callerOrigins: [...origins.matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]).slice(0, 20),
    });
  }
  return out;
}

async function getText(url: string, opts: SafeFetchOptions | undefined, accept: string[], maxBytes: number) {
  return safeFetch(url, { ...opts, accept, maxBytes, maxRedirects: Math.min(opts?.maxRedirects ?? 2, 2) });
}

/** Origin of an external-agent reference, or null when it is not an absolute http(s) URL. */
function refOrigin(ref: string): string | null {
  try {
    const u = new URL(ref);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

function inspectNetwork(text: string, name: string, frontMan: string, linkLabels: Record<string, unknown> | null, allowed: (origin: string) => boolean) {
  const errors: string[] = [];
  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = parseHocon(text);
  } catch (e) {
    return { errors: [`HOCON/JSON parse failed: ${str((e as Error).message, 200)}`], warnings, agents: [], externals: [], mcps: [], model: null, frontManMatches: false, linkLabels: null };
  }
  const net = new AgentNetwork(parsed, name);
  const v = validateNetwork(net);
  errors.push(...v.errors.map((e) => `Runtime validation: ${str(e, 300)}`));
  warnings.push(...v.warnings.map((w) => str(w, 300)));
  const found = net.findFrontMan();
  const frontManMatches = found === frontMan;
  if (!frontManMatches) errors.push(`Network front agent is "${str(found ?? "none", 80)}", but the manifest declares "${frontMan}".`);
  const cfg = net.config as Record<string, unknown>;
  const tools = Array.isArray(cfg.tools) ? (cfg.tools as Record<string, unknown>[]) : [];
  const agents = tools.slice(0, 50).map((t) => ({ name: str(t.name, 80), description: str((t.function as Record<string, unknown> | undefined)?.description, 300) }));
  const labels = isObj(cfg.link_labels) ? cfg.link_labels : linkLabels;
  const externals = v.externals.slice(0, 50).map((ref) => {
    const origin = refOrigin(ref);
    return { ref: str(ref, 300), label: labels && typeof labels[ref] === "string" ? str(labels[ref], 120) : null, origin, allowedByPolicy: origin ? allowed(origin) : true };
  });
  for (const e of externals) if (e.origin && !e.allowedByPolicy) warnings.push(`Peer ${e.origin} is referenced but not permitted by the site's peer policy.`);
  const model = strOrNull((cfg.llm_config as Record<string, unknown> | undefined)?.model_name, 120);
  return { errors, warnings, agents, externals, mcps: v.mcps.slice(0, 20).map((m) => str(m, 300)), model, frontManMatches, linkLabels: labels };
}

export interface DiscoverOptions {
  fetchOptions?: SafeFetchOptions;
  now?: () => string;
  /** LifeMission's public origin, used to decide whether a bridge shares actions with it. */
  callerOrigin?: string;
}

/**
 * Probes for and inspects an existing agentic site. Returns null when no OAW manifest is
 * published (→ Agentify may generate a companion). Returns a record — valid or not — when one
 * IS published (→ Agentify must never generate a replacement).
 */
export async function discoverExistingAgenticSite(pageUrl: string, html: string, opts: DiscoverOptions = {}, extraUrls: string[] = []): Promise<ExistingAgenticSite | null> {
  const now = opts.now ?? (() => new Date().toISOString());
  let manifestUrl = "";
  let manifest: Record<string, unknown> | null = null;
  let manifestCors: string | null = null;
  let manifestSha256 = "";

  let probes = 0;
  for (const candidate of manifestCandidates(pageUrl, html, extraUrls)) {
    if (probes++ >= MAX_PROBES) break;
    try {
      const r = await getText(candidate, opts.fetchOptions, JSON_TYPES, 256 * 1024);
      const json = JSON.parse(r.body);
      // A file only counts as an OAW manifest when it lists networks; anything else is ignored.
      if (isObj(json) && Array.isArray(json.networks)) {
        manifest = json;
        manifestUrl = r.finalUrl.split(/[?#]/)[0];
        manifestCors = r.cors ?? null;
        manifestSha256 = sha256(r.body);
        break;
      }
    } catch {
      /* not published here */
    }
  }
  if (!manifest) return null;

  const base = dirOf(new URL(manifestUrl));
  const siteBase = base.href;
  const manifestErrors: string[] = [];
  const warnings: string[] = [];

  // ---- Peer policy ----
  const allowedPeers = strList(manifest.allowed_peers, 100, 200);
  if (!Array.isArray(manifest.allowed_peers)) manifestErrors.push("allowed_peers must be an array.");
  const pp = isObj(manifest.peer_policy) ? manifest.peer_policy : null;
  const peerPolicy = pp ? { mode: str(pp.mode, 40), denyOrigins: strList(pp.deny_origins, 100, 200), note: str(pp.note, 400) } : null;
  if (!peerPolicy?.mode) manifestErrors.push("peer_policy.mode is required.");
  const allowedOrigins = new Set(allowedPeers.map((p) => refOrigin(p) ?? p));
  const allowed = (origin: string) =>
    origin === base.origin || (!peerPolicy?.denyOrigins.includes(origin) && (peerPolicy?.mode === "open" || allowedOrigins.has(origin) || allowedOrigins.has("*")));

  // ---- Router ----
  const r = isObj(manifest.llm_router) ? manifest.llm_router : null;
  const llmRouter = r ? { baseUrl: strOrNull(r.base_url, 200), byokRouter: strOrNull(r.byok_router, 200), mock: boolOrNull(r.mock) } : null;
  if (!llmRouter?.baseUrl) manifestErrors.push("llm_router.base_url is required (top-site LLM router metadata).");

  const am = isObj(manifest.agent_mcp) ? manifest.agent_mcp : null;
  const agentMcp = am ? { protocol: strOrNull(am.protocol, 80), available: boolOrNull(am.available), reason: strOrNull(am.reason, 300), url: strOrNull(am.url, 300) } : null;
  const lk = isObj(manifest.linking) ? manifest.linking : null;
  const linking = lk
    ? {
        protocol: strOrNull(lk.protocol, 80),
        exports: (Array.isArray(lk.exports) ? lk.exports : []).filter(isObj).map((e) => str(e.network, 80)).filter(Boolean).slice(0, 20),
        imports: Array.isArray(lk.imports) ? lk.imports.length : 0,
      }
    : null;
  const dep = isObj(manifest.deployment) ? manifest.deployment : null;
  const deployment = dep
    ? Object.fromEntries(
        Object.entries(dep)
          .slice(0, 20)
          .filter(([, v]) => ["string", "boolean", "number"].includes(typeof v) || v === null)
          .map(([k, v]) => [str(k, 60), typeof v === "string" ? str(v, 200) : (v as boolean | number | null)]),
      )
    : null;

  // ---- links.json ----
  const linksUrl = new URL("links.json", base).href;
  const links = { url: linksUrl, fetched: false, valid: false };
  let linkMap: Record<string, unknown> = {};
  try {
    const lr = await getText(linksUrl, opts.fetchOptions, JSON_TYPES, 128 * 1024);
    const lj = JSON.parse(lr.body);
    links.fetched = true;
    links.valid = isObj(lj) && lj.version === 1 && (lj.networks === undefined || isObj(lj.networks));
    if (!links.valid) warnings.push("links.json is present but not a version 1 link map.");
    if (isObj(lj) && isObj(lj.networks)) linkMap = lj.networks;
  } catch {
    warnings.push("links.json was not found (optional when the network has no named peer references).");
  }

  // ---- Networks: resolve every hocon, fetch and validate ----
  const rawNets = (manifest.networks as unknown[]).filter(isObj);
  if (!rawNets.length) manifestErrors.push("networks must list at least one network.");
  if (rawNets.length > MAX_NETWORKS) warnings.push(`Only the first ${MAX_NETWORKS} networks were inspected.`);
  const networks: ExistingNetwork[] = [];
  for (const [i, n] of rawNets.slice(0, MAX_NETWORKS).entries()) {
    const name = str(n.name, 80);
    const frontMan = str(n.front_man, 80);
    const hocon = str(n.hocon, 500);
    const errors: string[] = [];
    if (!name) errors.push(`networks[${i}].name is required.`);
    if (!frontMan) errors.push(`networks[${i}].front_man is required.`);
    if (!hocon) errors.push(`networks[${i}].hocon is required.`);
    let definitionUrl = "";
    try {
      definitionUrl = hocon ? new URL(hocon, base).href : "";
      if (definitionUrl && !/^https?:$/.test(new URL(definitionUrl).protocol)) throw new Error("scheme");
    } catch {
      errors.push(`networks[${i}].hocon is not a valid relative path or http(s) URL.`);
      definitionUrl = "";
    }
    const net: ExistingNetwork = {
      name, frontMan,
      description: str(n.description, 600),
      tags: strList(n.tags, 20, 60),
      sampleQueries: strList(n.sample_queries, 10, 300),
      peerUrl: name ? new URL(encodeURIComponent(name), base).href : "",
      definitionUrl, definitionFetched: false, definitionSha256: null, model: null, agents: [], externalPeers: [], mcpServers: [],
      frontManMatches: false, valid: false, errors, warnings: [],
    };
    if (definitionUrl && name && frontMan) {
      try {
        const dr = await getText(definitionUrl, opts.fetchOptions, JSON_TYPES, 1024 * 1024);
        net.definitionFetched = true;
        net.definitionSha256 = sha256(dr.body);
        const res = inspectNetwork(dr.body, name, frontMan, isObj(linkMap[name]) ? (linkMap[name] as Record<string, unknown>) : null, allowed);
        net.errors.push(...res.errors);
        net.warnings.push(...res.warnings);
        Object.assign(net, { agents: res.agents, externalPeers: res.externals, mcpServers: res.mcps, model: res.model, frontManMatches: res.frontManMatches });
      } catch (e) {
        net.errors.push(`Network definition could not be fetched: ${str((e as Error).message, 200)}`);
      }
    }
    net.valid = net.errors.length === 0;
    networks.push(net);
  }

  // ---- Actions: module + bridge, read as text only ----
  let actions: ExistingAgenticSite["actions"] = null;
  if (isObj(manifest.actions)) {
    const a = manifest.actions;
    const listed = strList(a.agentTools, 100, 80).filter((t) => TOOL_NAME.test(t));
    const moduleUrl = typeof a.module === "string" ? safeResolve(a.module, base) : null;
    const bridgeUrl = typeof a.bridge === "string" ? safeResolve(a.bridge, base) : null;
    let declared: ReturnType<typeof parseActionModule> = [];
    let moduleFetched = false;
    let moduleSha256: string | null = null;
    if (moduleUrl) {
      try {
        const mr = await getText(moduleUrl, opts.fetchOptions, JS_TYPES, 512 * 1024);
        moduleFetched = true;
        moduleSha256 = sha256(mr.body);
        declared = parseActionModule(mr.body);
      } catch {
        warnings.push("The action module could not be fetched; tool effects are unknown and treated as the strictest mode.");
      }
    }
    let bridgeReachable = false;
    const bridgeShared: string[] = [];
    if (bridgeUrl) {
      try {
        await getText(bridgeUrl, opts.fetchOptions, ["text/html"], 128 * 1024);
        bridgeReachable = true;
        // The bridge reads its own folder's agent-manifest.json; only an action module named there is shared.
        const bm = JSON.parse((await getText(new URL("agent-manifest.json", bridgeUrl).href, opts.fetchOptions, JSON_TYPES, 64 * 1024)).body);
        const bmod = isObj(bm) && isObj(bm.actions) && typeof bm.actions.module === "string" ? safeResolve(bm.actions.module, new URL(".", bridgeUrl)) : null;
        if (bmod) {
          const bsrc = await getText(bmod, opts.fetchOptions, JS_TYPES, 256 * 1024);
          for (const t of parseActionModule(bsrc.body)) {
            const forUs = t.callerOrigins.includes("*") || (!!opts.callerOrigin && t.callerOrigins.includes(opts.callerOrigin));
            if (t.availability === "bridge" && forUs) bridgeShared.push(t.name);
          }
        }
      } catch {
        /* bridge absent or shares nothing */
      }
    }
    const names = [...new Set([...listed, ...declared.map((d) => d.name)])].slice(0, 100);
    const tools: ExistingSiteTool[] = names.map((name) => {
      const d = declared.find((x) => x.name === name);
      const effect = d?.effect ?? "unknown";
      return {
        name,
        description: d?.description ?? "",
        effect,
        mode: modeForEffect(effect),
        listedInManifest: listed.includes(name),
        declaredInModule: !!d,
        sharedWithPeers: bridgeShared.includes(name),
      };
    });
    for (const t of listed) if (moduleFetched && !declared.some((d) => d.name === t)) warnings.push(`agentTools lists "${t}" but the action module does not register it.`);
    actions = { moduleUrl, moduleFetched, moduleSha256, bridgeUrl, bridgeReachable, bridgeSharedActions: bridgeShared, tools };
  }

  // ---- Runtime / executability ----
  const reasons: string[] = [];
  const manifestValid = manifestErrors.length === 0;
  if (!manifestValid) reasons.push("Manifest is missing required fields.");
  if (!networks.length || !networks.every((n) => n.valid)) reasons.push("A published network failed validation.");
  if (llmRouter?.mock === true || deployment?.browser_mock === true) reasons.push("The site declares a mock model router.");
  if (!manifestCors) warnings.push("No Access-Control-Allow-Origin header was observed on the manifest; browser peers may be unable to load it.");
  const executable = reasons.length === 0;
  if (executable) reasons.push("Manifest and every network validate with the reference runtime validator; a conforming OAW runtime can load the network from its original URL.");

  const brand = str(manifest.brand, 120) || networks[0]?.name || new URL(manifestUrl).hostname;
  return {
    manifestUrl,
    manifestSha256,
    siteBase,
    brand,
    manifestValid,
    manifestErrors,
    warnings: [...new Set([...warnings, ...networks.flatMap((n) => n.warnings)])].slice(0, 30),
    manifestCors,
    networks,
    llmRouter,
    allowedPeers,
    peerPolicy,
    agentMcp,
    linking,
    deployment,
    actions,
    links,
    runtime: { executable, selfContained: deployment?.self_contained_runtime === true, reasons },
    fetchedAt: now(),
  };
}

function safeResolve(ref: string, base: URL): string | null {
  try {
    const u = new URL(ref, base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Loads a published network from its ORIGINAL peer URL the way a caller runtime does
 * (spec §3.2): site base + exact network name → manifest → hocon → validate.
 */
export async function resolvePeerNetwork(peerUrl: string, opts: DiscoverOptions = {}): Promise<PeerResolution> {
  const now = opts.now ?? (() => new Date().toISOString());
  const u = new URL(peerUrl);
  const base = dirOf(u);
  const name = decodeURIComponent(u.pathname.slice(base.pathname.length));
  const manifestUrl = new URL("agent-manifest.json", base).href;
  const out: PeerResolution = { ok: false, peerUrl, manifestUrl, definitionUrl: null, network: name, frontMan: null, agents: [], errors: [], runtimeUrl: base.href, resolvedAt: now(), manifestSha256: null, definitionSha256: null };
  try {
    const mBody = (await getText(manifestUrl, opts.fetchOptions, JSON_TYPES, 256 * 1024)).body;
    out.manifestSha256 = sha256(mBody);
    const m = JSON.parse(mBody);
    const entry = (isObj(m) && Array.isArray(m.networks) ? m.networks : []).filter(isObj).find((n) => n.name === name);
    if (!entry) {
      out.errors.push(`The manifest has no network named exactly "${name}".`);
      return out;
    }
    out.frontMan = str(entry.front_man, 80);
    out.definitionUrl = new URL(String(entry.hocon ?? ""), base).href;
    const text = (await getText(out.definitionUrl, opts.fetchOptions, JSON_TYPES, 1024 * 1024)).body;
    out.definitionSha256 = sha256(text);
    const res = inspectNetwork(text, name, out.frontMan, null, () => true);
    out.errors.push(...res.errors);
    out.agents = res.agents.map((a) => a.name);
  } catch (e) {
    out.errors.push(`Could not load the network from its original URL: ${str((e as Error).message, 200)}`);
  }
  out.ok = out.errors.length === 0;
  return out;
}
