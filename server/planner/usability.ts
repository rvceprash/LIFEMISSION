import type { RegistryAgent } from "../../shared/agentify";
import type { CredentialRequirement, MissionUsability } from "../../shared/missions";
import type { AgentObservation } from "../store/types";
import type { CandidateAgent } from "./retrieval";

/**
 * Mission usability is LifeMission's view, separate from AgentMarket execution readiness: an agent can be
 * EXECUTABLE_NOW (LifeMission can send it a request) yet useless to a mission because it needs its OWN
 * credential that LifeMission does not hold. Derived from evidence only:
 *   - an observed credential gate (it answered LifeMission with "provide an API key…") → REQUIRED;
 *   - an agent card that declares authentication but does not require it → OPTIONAL;
 *   - Open Agentic Web networks (public files, run on the user's own model) → NONE;
 *   - otherwise UNKNOWN (no evidence either way).
 * Agents whose cards REQUIRE credentials are already excluded by readiness ("Requires credentials").
 */
export function credentialRequirement(agent: RegistryAgent, obs: AgentObservation | undefined): { requirement: CredentialRequirement; evidence: string | null } {
  if (obs?.credentialGate) {
    return { requirement: "REQUIRED", evidence: `Asked for its own API credential when LifeMission called it (${obs.credentialGate.count}×, last ${obs.credentialGate.lastObservedAt.slice(0, 10)}).` };
  }
  const card = agent.externalCard as (RegistryAgent["externalCard"] & { authRequired?: boolean }) | null | undefined;
  if (card && card.authentication?.length && card.authRequired === false) return { requirement: "OPTIONAL", evidence: `Its agent card declares optional authentication (${card.authentication.join(", ")}).` };
  if (agent.type === "open-agentic-web") return { requirement: "NONE", evidence: "Open Agentic Web network: public files, run in your browser on your own model." };
  return { requirement: "UNKNOWN", evidence: null };
}

export function missionUsability(c: CandidateAgent, requirement: CredentialRequirement): MissionUsability {
  if (c.readiness.state !== "EXECUTABLE_NOW") return "UNAVAILABLE";
  if (requirement === "REQUIRED") return "REQUIRES_CREDENTIAL";
  return "READY";
}
