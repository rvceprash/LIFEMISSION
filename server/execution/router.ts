import { randomUUID } from "node:crypto";
import type {
  AgentActivityEvent,
  AgentCapability,
  ExecutionErrorCategory,
  NormalizedExecutionResult,
  OawExecutionPlan,
  RegistryAgent,
} from "../../shared/agentify";
import { evaluateCapability } from "../agentpass/policy";
import type { SafeFetchOptions } from "../net/safeFetch";
import type { Store } from "../store/types";
import { jsonRpcVersions, sendA2AMessage, type A2AOutcome } from "./a2aAdapter";
import { classifyExecution } from "./readiness";

/**
 * Protocol-neutral execution router:
 *   AgentMarket record → readiness → AgentPass decision (+ user approval) → protocol adapter → normalized result.
 * Every step is written to agentActivity. Adapters: OAW (existing execution plan, unchanged) and A2A.
 */

export interface ExecuteRequest {
  agent: RegistryAgent;
  capabilityId: string;
  input: { message: string };
  missionId: string;
  authorization: { uid: string; /** The signed-in user explicitly approved this request (AgentPass approval_required). */ approved: boolean };
}

export interface RouterDeps {
  store: Store;
  fetchOptions?: SafeFetchOptions;
  now?: () => Date;
  disabledSources: () => Promise<Set<string>>;
  /** The existing OAW execution-plan service (loads the ORIGINAL network). */
  oawExecutionPlan: (uid: string, agentId: string, capabilityId?: string) => Promise<OawExecutionPlan>;
  a2aTimeoutMs?: number;
  /** Default true. */
  requireHttps?: boolean;
}

const MAX_MESSAGE = 4000;
const domainOf = (u: string | null | undefined) => {
  try {
    return u ? new URL(u).host : null;
  } catch {
    return null;
  }
};

export function createExecutionRouter(deps: RouterDeps) {
  const now = () => (deps.now ? deps.now() : new Date()).toISOString();

  return {
    async executeAgent(req: ExecuteRequest): Promise<NormalizedExecutionResult> {
      const { agent, capabilityId, authorization } = req;
      const executionId = randomUUID();
      const startedAt = now();
      const t0 = Date.now();
      const readiness = classifyExecution(agent, await deps.disabledSources(), { requireHttps: deps.requireHttps });
      const protocol = readiness.protocol;
      const endpointDomain = domainOf(readiness.endpoint);
      const cap: AgentCapability | undefined = agent.capabilities.find((c) => c.id === capabilityId);

      const log = async (e: Partial<AgentActivityEvent> & Pick<AgentActivityEvent, "actor" | "eventType" | "summary" | "status">) => {
        const at = now();
        await deps.store.activity.append({
          id: randomUUID(),
          executionId,
          missionId: req.missionId,
          actorUid: authorization.uid,
          agentId: agent.id,
          agentName: agent.name,
          protocol,
          capabilityId,
          authorizationDecision: null,
          endpointDomain,
          errorCategory: null,
          startedAt,
          completedAt: at,
          latencyMs: null,
          at,
          ...e,
        });
      };
      const result = (over: Partial<NormalizedExecutionResult>): NormalizedExecutionResult => ({
        executionId,
        status: "failed",
        protocol,
        protocolVersion: readiness.version,
        binding: readiness.binding,
        endpointDomain,
        agentId: agent.id,
        agentName: agent.name,
        capabilityId,
        agentPass: null,
        approvedByUser: false,
        latencyMs: null,
        httpStatus: null,
        remoteState: null,
        taskId: null,
        contextId: null,
        text: null,
        data: [],
        error: null,
        ...over,
      });
      const reject = async (r: NormalizedExecutionResult) => {
        await log({ actor: "LifeMission", eventType: "result.rejected", summary: `Result rejected · ${r.error?.message ?? r.status}`, status: r.status, errorCategory: r.error?.category ?? null, latencyMs: Date.now() - t0 });
        await deps.store.audit.append({ type: "agent.execution", actorUid: authorization.uid, subjectId: agent.id, detail: { executionId, missionId: req.missionId, capabilityId, status: r.status, errorCategory: r.error?.category ?? null }, at: now() });
        return r;
      };

      await log({ actor: "LifeMission", eventType: "capability.requested", summary: `Requested capability: ${cap?.name ?? capabilityId}`, status: "requested" });

      // 1. AgentMarket: is this agent executable right now?
      if (readiness.state !== "EXECUTABLE_NOW") {
        const err = { category: "not_executable" as ExecutionErrorCategory, message: `${readiness.state}: ${readiness.reasons.join(" ")}` };
        await log({ actor: "AgentMarket", eventType: "execution.blocked", summary: `${agent.name} is not executable (${readiness.state})`, status: "not_executable", errorCategory: err.category });
        return reject(result({ status: "not_executable", error: err }));
      }
      await log({ actor: "AgentMarket", eventType: "agent.selected", summary: `Selected ${agent.name}`, status: "selected" });

      // 2. AgentPass (server-side policy over the registry record), then explicit user approval when required.
      const ev = evaluateCapability(agent, { capabilityId });
      const label = protocol === "a2a" ? "A2A" : protocol === "open-agentic-web" ? "OAW" : "Agent";
      if (ev.decision === "denied") {
        await log({ actor: "AgentPass", eventType: "agentpass.decision", summary: `${label} request denied · ${ev.reasons[0] ?? ""}`, status: "denied", authorizationDecision: "denied", errorCategory: "agentpass_denied" });
        return reject(result({ status: "denied", agentPass: ev, error: { category: "agentpass_denied", message: ev.reasons.join(" ") } }));
      }
      if (ev.decision === "approval_required" && (ev.requiresMandate || !authorization.approved)) {
        const why = ev.requiresMandate ? "A transaction mandate is required and cannot be satisfied here." : "Explicit user approval is required before contacting this agent.";
        await log({ actor: "AgentPass", eventType: "agentpass.decision", summary: `${label} request needs approval · ${why}`, status: "approval_required", authorizationDecision: "approval_required", errorCategory: "approval_required" });
        return reject(result({ status: "approval_required", agentPass: ev, error: { category: "approval_required", message: why } }));
      }
      const approvedByUser = ev.decision === "approval_required";
      await log({
        actor: "AgentPass",
        eventType: "agentpass.decision",
        summary: `${label} action authorized${approvedByUser ? " (approved by you)" : ""}`,
        status: "authorized",
        authorizationDecision: ev.decision,
      });
      if (approvedByUser) await log({ actor: "User", eventType: "agentpass.approval.granted", summary: `You approved contacting ${agent.name}`, status: "approved", authorizationDecision: "approval_required" });

      // 3. Protocol adapter.
      if (protocol === "open-agentic-web") {
        const plan = await deps.oawExecutionPlan(authorization.uid, agent.id, capabilityId);
        const ok = plan.loadable;
        await log({
          actor: agent.name,
          eventType: ok ? "oaw.network.loaded" : "oaw.network.failed",
          summary: ok ? `Network loaded from its original URL · ${plan.networkName} → ${plan.frontMan}` : `Network could not be loaded · ${plan.freshness.reason}`,
          status: ok ? "loaded" : "failed",
          latencyMs: Date.now() - t0,
          errorCategory: ok ? null : "endpoint_unavailable",
        });
        const r = result({
          status: ok ? "handoff_ready" : "failed",
          agentPass: ev,
          approvedByUser,
          latencyMs: Date.now() - t0,
          plan,
          error: ok ? null : { category: "endpoint_unavailable", message: plan.freshness.reason },
        });
        if (!ok) return reject(r);
        await log({ actor: "LifeMission", eventType: "result.accepted", summary: "Execution plan accepted · hand off to the OAW runtime", status: r.status, latencyMs: r.latencyMs });
        await deps.store.audit.append({ type: "agent.execution", actorUid: authorization.uid, subjectId: agent.id, detail: { executionId, missionId: req.missionId, capabilityId, status: r.status }, at: now() });
        return r;
      }

      if (protocol === "a2a" && agent.externalCard) {
        const text = String(req.input.message ?? "").trim();
        if (!text) return reject(result({ status: "failed", agentPass: ev, approvedByUser, error: { category: "incompatible_request", message: "Enter a message for the agent." } }));
        if (text.length > MAX_MESSAGE) return reject(result({ status: "failed", agentPass: ev, approvedByUser, error: { category: "incompatible_request", message: `Messages are limited to ${MAX_MESSAGE} characters.` } }));
        const attempts = jsonRpcVersions(agent.externalCard, deps.requireHttps ?? true);
        await log({ actor: "LifeMission", eventType: "a2a.execution.started", summary: `A2A execution started (${attempts.map((a) => a.version).join(", ")})`, status: "started" });
        let outcome: A2AOutcome | null = null;
        let used = attempts[0];
        for (const a of attempts) {
          used = a;
          await log({ actor: agent.name, eventType: "a2a.request.sent", summary: `A2A ${a.version} request sent (SendMessage)`, status: "sent", endpointDomain: domainOf(a.url) });
          outcome = await sendA2AMessage({ endpoint: a.url, version: a.version, text, timeoutMs: deps.a2aTimeoutMs }, deps.fetchOptions);
          const responded = outcome.httpStatus !== null;
          await log({
            actor: agent.name,
            eventType: responded ? "a2a.response.received" : "a2a.request.failed",
            summary: responded ? `Response received · ${outcome.latencyMs} ms${outcome.ok ? "" : ` · ${outcome.error?.category}`}` : `No response · ${outcome.error?.category} · ${outcome.latencyMs} ms`,
            status: outcome.ok ? "ok" : "error",
            latencyMs: outcome.latencyMs,
            endpointDomain: domainOf(a.url),
            errorCategory: outcome.error?.category ?? null,
          });
          // Retry once with the other advertised version only when the remote rejected the version/method.
          const versionProblem = outcome.error?.category === "unsupported_version" || (outcome.error?.category === "incompatible_request" && outcome.error.code === -32601);
          if (!versionProblem) break;
        }
        const o = outcome!;
        // succeeded ONLY when the remote endpoint completed the task (or answered with a Message).
        const status = o.ok ? "succeeded" : o.error?.category === "input_required" ? "input_required" : o.error?.category === "other" && o.remoteState ? "pending" : "failed";
        const r = result({
          status,
          protocolVersion: used.version,
          endpointDomain: domainOf(used.url),
          agentPass: ev,
          approvedByUser,
          latencyMs: o.latencyMs,
          httpStatus: o.httpStatus,
          remoteState: o.remoteState,
          taskId: o.taskId,
          contextId: o.contextId,
          text: o.text,
          data: o.data,
          error: o.error,
        });
        if (status !== "succeeded") return reject(r);
        await log({ actor: "LifeMission", eventType: "result.accepted", summary: "Result accepted", status: "succeeded", latencyMs: o.latencyMs, endpointDomain: domainOf(used.url) });
        await deps.store.audit.append({ type: "agent.execution", actorUid: authorization.uid, subjectId: agent.id, detail: { executionId, missionId: req.missionId, capabilityId, status, protocolVersion: used.version }, at: now() });
        return r;
      }

      return reject(result({ status: "not_executable", agentPass: ev, error: { category: "not_executable", message: `No adapter for protocol ${protocol ?? "unknown"}.` } }));
    },
  };
}

export type ExecutionRouter = ReturnType<typeof createExecutionRouter>;
