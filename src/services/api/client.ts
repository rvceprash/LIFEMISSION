import { auth } from "../firebase/config";
import type {
  AgentPassEvaluation,
  AgentifyDraft,
  AnalyzeStreamEvent,
  DiscoveryCandidate,
  OawExecutionPlan,
  RegistryAgent,
} from "../../../shared/agentify";
import type { AgentSource, AgentSourceKind, SourcePreview, SourceTestResult, SyncSummary } from "../../../shared/sources";

/** Source as served to the browser (creator uid stripped). */
export type MarketSource = AgentSource & { ownedByYou: boolean };

/** Registry agent as served to the browser (owner uid stripped by the backend). */
export type MarketAgent = RegistryAgent & { ownedByYou: boolean };

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const UNAVAILABLE = new ApiError(0, "API_UNAVAILABLE", "The LifeMission API is not reachable. Start it with `npm run dev:api`.");

async function authHeader(): Promise<Record<string, string>> {
  const token = await auth?.currentUser?.getIdToken();
  if (!token) throw new ApiError(401, "UNAUTHENTICATED", "Sign in required.");
  return { Authorization: `Bearer ${token}` };
}

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers: { ...(await authHeader()), ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw UNAVAILABLE;
  }
  const json = await res.json().catch(() => null);
  if (!json) throw UNAVAILABLE;
  if (!res.ok) throw new ApiError(res.status, json.code ?? "ERROR", json.message ?? "Request failed.");
  return json as T;
}

export const api = {
  /** Streams analysis stages; resolves with the draft or throws ApiError with the backend's code. */
  async analyze(
    body: { url?: string; businessDescription?: string; demo?: boolean },
    onEvent: (e: AnalyzeStreamEvent) => void,
  ): Promise<AgentifyDraft> {
    let res: Response;
    try {
      res = await fetch(`${BASE}/api/agentify/analyze`, {
        method: "POST",
        headers: { ...(await authHeader()), "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify(body),
      });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw UNAVAILABLE;
    }
    if (!res.ok || !res.body) {
      const json = await res.json().catch(() => null);
      if (!json) throw UNAVAILABLE;
      throw new ApiError(res.status, json.code ?? "ERROR", json.message ?? "Request failed.");
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let draft: AgentifyDraft | null = null;
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const event = JSON.parse(line) as AnalyzeStreamEvent;
        onEvent(event);
        if (event.type === "error") throw new ApiError(422, event.code, event.message);
        if (event.type === "result") draft = event.draft;
      }
      if (done) break;
    }
    if (!draft) throw UNAVAILABLE;
    return draft;
  },
  updateDraft: (id: string, patch: { capabilities?: { id: string; accepted?: boolean; description?: string }[]; reviewed?: boolean; pricing?: Record<string, unknown> }) =>
    request<{ draft: AgentifyDraft }>(`/api/agentify/drafts/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }).then((r) => r.draft),
  testDraft: (id: string) => request<{ draft: AgentifyDraft }>(`/api/agentify/drafts/${encodeURIComponent(id)}/test`, { body: {} }).then((r) => r.draft),
  publishDraft: (id: string) => request<{ agent: MarketAgent }>(`/api/agentify/drafts/${encodeURIComponent(id)}/publish`, { body: {} }).then((r) => r.agent),
  listAgents: (params: { q?: string; mine?: boolean; sourceId?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.sourceId) qs.set("sourceId", params.sourceId);
    if (params.mine) qs.set("mine", "1");
    return request<{ agents: MarketAgent[] }>(`/api/agents${qs.size ? `?${qs}` : ""}`).then((r) => r.agents);
  },
  discover: (capability: string) =>
    request<{ candidates: DiscoveryCandidate[] }>(`/api/discovery?capability=${encodeURIComponent(capability)}`).then((r) => r.candidates),
  // ---- AgentMarket sources: every fetch/validation happens on the server ----
  listSources: () => request<{ sources: MarketSource[] }>("/api/agent-sources").then((r) => r.sources),
  testSource: (body: { sourceUrl: string; sourceType: AgentSourceKind }) =>
    request<{ result: SourceTestResult }>("/api/agent-sources/test", { body }).then((r) => r.result),
  previewSource: (body: { sourceUrl: string; sourceType: AgentSourceKind; limit?: number }) =>
    request<{ preview: SourcePreview }>("/api/agent-sources/preview", { body }).then((r) => r.preview),
  addSource: (body: { name: string; description?: string; sourceUrl: string; sourceType: AgentSourceKind }) =>
    request<{ source: MarketSource; sync: SyncSummary }>("/api/agent-sources", { body }),
  syncSource: (id: string) => request<{ sync: SyncSummary }>(`/api/agent-sources/${encodeURIComponent(id)}/sync`, { body: {} }).then((r) => r.sync),
  setSourceEnabled: (id: string, enabled: boolean) =>
    request<{ source: MarketSource }>(`/api/agent-sources/${encodeURIComponent(id)}`, { method: "PATCH", body: { enabled } }).then((r) => r.source),
  getDraft: (id: string) => request<{ draft: AgentifyDraft }>(`/api/agentify/drafts/${encodeURIComponent(id)}`).then((r) => r.draft),
  /** Execution contract for an imported agent: AgentMarket record → freshness → ORIGINAL network → AgentPass. */
  executionPlan: (agentId: string, capabilityId?: string) =>
    request<{ plan: OawExecutionPlan }>(`/api/agents/${encodeURIComponent(agentId)}/execution-plan`, { body: { capabilityId } }).then((r) => r.plan),
  evaluate: (agentId: string, capabilityId: string, amount?: number) =>
    request<{ evaluation: AgentPassEvaluation }>("/api/agentpass/evaluate", { body: { agentId, capabilityId, amount } }).then((r) => r.evaluation),
};
