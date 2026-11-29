import type { ExecutionReadinessInfo, RegistryAgent } from "../../shared/agentify";
import { registryGate } from "../registry/externalAgents";
import { cardReadiness } from "../registry/cardAgents";

/**
 * EXECUTABLE_NOW / ADAPTER_REQUIRED / DISCOVERY_ONLY / UNAVAILABLE for one registry agent, with reasons.
 * Registration, availability or a valid card alone never make an agent executable.
 */
export function classifyExecution(a: RegistryAgent, disabledSources: Set<string>, opts: { requireHttps?: boolean } = {}): ExecutionReadinessInfo {
  const none = { adapter: null, binding: null, version: null, endpoint: null };
  const protocol = a.externalCard?.protocol ?? (a.oaw ? "open-agentic-web" : null);
  const gate = registryGate(a, disabledSources);
  if (!gate.ok) return { state: "UNAVAILABLE", protocol, ...none, reasons: [gate.reason] };

  if (a.externalCard) {
    const r = cardReadiness(a.externalCard, opts.requireHttps ?? true);
    return {
      state: r.state,
      protocol: a.externalCard.protocol,
      adapter: r.state === "EXECUTABLE_NOW" ? "a2a-jsonrpc" : null,
      binding: r.iface?.binding ?? null,
      version: r.iface?.version ?? null,
      endpoint: r.iface?.url ?? null,
      reasons: r.reasons,
    };
  }
  if (a.oaw) {
    if (!a.oaw.runtime.executable) return { state: "UNAVAILABLE", protocol, ...none, reasons: a.oaw.runtime.reasons.length ? a.oaw.runtime.reasons : ["The published network is not executable."] };
    if (!a.oaw.networkLoad.ok) return { state: "UNAVAILABLE", protocol, ...none, reasons: ["The network did not load from its original URL at the last check."] };
    return {
      state: "EXECUTABLE_NOW",
      protocol,
      adapter: "oaw-peer-network",
      binding: "oaw-network",
      version: "MVP Profile 0.3",
      endpoint: a.oaw.networkUrl,
      reasons: ["The network loads from its original URL; it is invoked through an Open Agentic Web runtime (execution-plan handoff)."],
    };
  }
  if (a.source !== "external") {
    return { state: "DISCOVERY_ONLY", protocol: null, ...none, reasons: ["Agentified companion: capabilities were detected on the website; no approved integration exists to execute them."] };
  }
  return { state: "DISCOVERY_ONLY", protocol, ...none, reasons: ["No invocation mechanism is published for this agent."] };
}
