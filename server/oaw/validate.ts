import { isDeepStrictEqual } from "node:util";
import { AgentNetwork, validateNetwork } from "../vendor/oaw/kernel.js";
import { parseHocon } from "../vendor/oaw/hocon.js";
import { serveArtifact } from "../agentify/generate";
import type { OawArtifacts } from "../../shared/agentify";

/**
 * Validates generated OAW artifacts.
 *  - Network: the OFFICIAL reference-runtime validator (vendored kernel.js → validate_network,
 *    transpiled from neuro_san/kernel/validation.py) plus the official HOCON parser.
 *  - Network/manifest content rules: re-implemented from the reference skill's
 *    scripts/build_network.mjs checks (that script itself needs a site folder, a HOCON
 *    source and the skill's template text, so it is not run directly).
 */

export interface OawValidation {
  networkValid: boolean;
  manifestValid: boolean;
  linksValid: boolean;
  networkErrors: string[];
  manifestErrors: string[];
  linksErrors: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const PLACEHOLDER = /<[a-z_]+>|\bTODO\b/;

export function validateArtifacts(a: OawArtifacts): OawValidation {
  const networkErrors: string[] = [];
  const manifestErrors: string[] = [];
  const linksErrors: string[] = [];

  // ---- Network definition ----
  const served = serveArtifact(a, `${a.networkName}.network.json`) ?? "";
  let parsed: unknown;
  try {
    parsed = parseHocon(served); // JSON is valid HOCON; this is what the browser runtime parses.
  } catch (e) {
    networkErrors.push(`HOCON parse: ${(e as Error).message}`);
  }
  if (parsed !== undefined) {
    if (!isDeepStrictEqual(parsed, JSON.parse(served))) networkErrors.push("Runtime HOCON parser does not read the network the same as JSON.");
    const net = new AgentNetwork(parsed, a.networkName);
    const result = validateNetwork(net);
    networkErrors.push(...result.errors.map((e) => `Runtime validation: ${e}`));
    if (result.externals.length || result.mcps.length) networkErrors.push("Companion networks must not reference external agents or MCP servers.");

    const front = net.findFrontMan();
    if (front !== a.frontMan) networkErrors.push(`Front agent is "${front}", expected "${a.frontMan}".`);

    const cfg = net.config as Record<string, unknown>;
    const model = (cfg.llm_config as Record<string, unknown> | undefined)?.model_name;
    if (typeof model !== "string" || !model.trim() || model === "mock-1") networkErrors.push("llm_config.model_name must name a model.");
    if ("demo_mode" in cfg) networkErrors.push("Top-level demo_mode is not allowed.");
    const meta = cfg.metadata as Record<string, unknown> | undefined;
    if (!isObj(meta) || typeof meta.description !== "string" || !meta.description) networkErrors.push("metadata.description is required.");

    const strs = ((cfg.commondefs as Record<string, unknown> | undefined)?.replacement_strings ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(strs)) {
      if (typeof v === "string" && /\{[A-Za-z0-9_]+\}/.test(v)) networkErrors.push(`commondefs.replacement_strings.${k} contains a nested placeholder.`);
    }
    const agents = Array.isArray(cfg.tools) ? (cfg.tools as Record<string, unknown>[]) : [];
    const names = new Set<string>();
    for (const agent of agents) {
      const name = String(agent.name ?? "(unnamed)");
      if (names.has(name)) networkErrors.push(`Duplicate agent name "${name}".`);
      names.add(name);
      const fn = agent.function as Record<string, unknown> | undefined;
      if (!isObj(fn) || typeof fn.description !== "string" || !fn.description) networkErrors.push(`${name}: function.description is required.`);
      if (typeof agent.instructions !== "string" || !agent.instructions.trim()) networkErrors.push(`${name}: an LLM agent needs instructions.`);
      else if (/\{[A-Za-z0-9_]+\}/.test(agent.instructions)) networkErrors.push(`${name}: instructions contain an unresolved placeholder.`);
      if (agent.class || agent.toolbox) networkErrors.push(`${name}: toolbox/class tools cannot run in a static browser bundle.`);
    }
    if (PLACEHOLDER.test(served)) networkErrors.push("Network contains an unfilled placeholder or TODO.");
  }

  // ---- Manifest ----
  const m = a.manifest;
  const nets = Array.isArray(m.networks) ? (m.networks as Record<string, unknown>[]) : [];
  const entry = nets[0];
  if (!entry) manifestErrors.push("networks[0] is missing.");
  else {
    if (entry.name !== a.networkName) manifestErrors.push(`networks[0].name is "${String(entry.name)}", expected "${a.networkName}".`);
    if (entry.front_man !== a.frontMan) manifestErrors.push(`networks[0].front_man must be "${a.frontMan}".`);
    if (entry.hocon !== `./${a.networkName}.network.json`) manifestErrors.push("networks[0].hocon must point at the published network file.");
    const sq = (a.network.metadata as Record<string, unknown> | undefined)?.sample_queries;
    if (!isDeepStrictEqual(entry.sample_queries, sq)) manifestErrors.push("networks[0].sample_queries differs from metadata.sample_queries.");
  }
  const router = m.llm_router as Record<string, unknown> | undefined;
  if (!isObj(router) || !router.base_url) manifestErrors.push("llm_router.base_url is required.");
  if (!isObj(router) || !router.byok_router) manifestErrors.push("llm_router.byok_router is required for BYOK.");
  if (!Array.isArray(m.allowed_peers)) manifestErrors.push("allowed_peers must be an array.");
  if (!isObj(m.peer_policy) || typeof m.peer_policy.mode !== "string") manifestErrors.push("peer_policy.mode is required.");
  if (!isObj(m.deployment) || m.deployment.mode !== "static") manifestErrors.push('deployment.mode must be "static".');
  const linking = m.linking as Record<string, unknown> | undefined;
  const agentMcp = m.agent_mcp as Record<string, unknown> | undefined;
  if (!isObj(linking) || !isObj(agentMcp)) manifestErrors.push("linking and agent_mcp are required.");
  else {
    const exports = Array.isArray(linking.exports) ? (linking.exports as Record<string, unknown>[]) : [];
    if (!exports.some((e) => e.network === a.networkName)) manifestErrors.push(`linking.exports has no entry for "${a.networkName}".`);
    if (agentMcp.network !== a.networkName || agentMcp.front_man !== a.frontMan) manifestErrors.push("agent_mcp.network/front_man do not match the network.");
    const lp = String(linking.protocol ?? "").match(/^(.+)-link\/v1$/)?.[1];
    if (!lp) manifestErrors.push('linking.protocol must be "<protocol_name>-link/v1".');
    else if (agentMcp.protocol !== `${lp}-agent-mcp/v1`) manifestErrors.push(`agent_mcp.protocol must be "${lp}-agent-mcp/v1".`);
  }
  if (PLACEHOLDER.test(JSON.stringify(m))) manifestErrors.push("Manifest contains an unfilled placeholder or TODO.");

  // ---- links.json ----
  const l = a.links;
  if (l.version !== 1) linksErrors.push("links.json version must be 1.");
  if (!isObj(l.networks) || !isObj((l.networks as Record<string, unknown>)[a.networkName])) linksErrors.push(`links.json has no entry for "${a.networkName}".`);

  return {
    networkValid: networkErrors.length === 0,
    manifestValid: manifestErrors.length === 0 && linksErrors.length === 0,
    linksValid: linksErrors.length === 0,
    networkErrors,
    manifestErrors,
    linksErrors,
  };
}

/**
 * Loads the network the way a caller runtime does (spec §3.2): derive the site base from the
 * network URL, read agent-manifest.json, select the exact network name, resolve `hocon`
 * against the base, parse and validate. `read` returns the served bytes for a path.
 */
export function simulatePeerLoad(networkUrl: string, read: (file: string) => string | null): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const url = new URL(networkUrl);
  const name = url.pathname.split("/").pop() ?? "";
  const base = new URL(url.pathname.slice(0, url.pathname.lastIndexOf("/") + 1), url);
  const manifestText = read("agent-manifest.json");
  if (!manifestText) return { ok: false, errors: [`No agent-manifest.json at ${base.href}`] };
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    return { ok: false, errors: ["agent-manifest.json is not valid JSON."] };
  }
  const entry = (Array.isArray(manifest.networks) ? (manifest.networks as Record<string, unknown>[]) : []).find((n) => n.name === name);
  if (!entry) return { ok: false, errors: [`Manifest has no network named exactly "${name}".`] };
  const hoconUrl = new URL(String(entry.hocon ?? ""), base);
  if (hoconUrl.origin !== base.origin || !hoconUrl.pathname.startsWith(base.pathname)) errors.push("hocon resolves outside the site base.");
  const file = hoconUrl.pathname.slice(base.pathname.length);
  const text = read(file);
  if (!text) return { ok: false, errors: [...errors, `Network file ${file} not found.`] };
  try {
    const net = new AgentNetwork(parseHocon(text), name);
    const v = validateNetwork(net);
    errors.push(...v.errors);
    if (net.findFrontMan() !== entry.front_man) errors.push("Front agent does not match the manifest front_man.");
  } catch (e) {
    errors.push(`Parse failed: ${(e as Error).message}`);
  }
  return { ok: errors.length === 0, errors };
}
