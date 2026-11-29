import { randomUUID } from "node:crypto";
import type { ExecutionErrorCategory, ExternalCardRecord } from "../../shared/agentify";
import { AgentifyError } from "../net/errors";
import { safePostJson, type SafeFetchOptions } from "../net/safeFetch";
import { a2aMajorMinor } from "../registry/nanda";

/**
 * A2A client for the JSON-RPC 2.0 binding, implemented from the official specification:
 *  - A2A 1.0  (a2aproject/A2A docs/specification.md §9): method "SendMessage", header A2A-Version: 1.0,
 *    Message { role: "ROLE_USER", parts: [{ text }], messageId }, result { task } | { message },
 *    TaskState "TASK_STATE_*".
 *  - A2A 0.3  (v0.3.0 specification): method "message/send", Message { kind: "message", role: "user",
 *    parts: [{ kind: "text", text }], messageId }, result Task (kind "task") | Message (kind "message"),
 *    TaskState "completed" | "failed" | ….
 * Blocking send only (no streaming, no push). No credentials are ever sent. Nothing provider-specific.
 */

export interface A2AInvocation {
  endpoint: string;
  version: "1.0" | "0.3";
  text: string;
  timeoutMs?: number;
}

export interface A2AOutcome {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  remoteState: string | null;
  taskId: string | null;
  contextId: string | null;
  text: string | null;
  data: unknown[];
  /** Set when not ok, or when the task stopped in a non-terminal state. */
  error: { category: ExecutionErrorCategory; message: string; code?: number | string } | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const MAX_TEXT = 8000;
const MAX_DATA = 8000;

export function buildRequest(version: "1.0" | "0.3", text: string, id: string, messageId: string): { body: Record<string, unknown>; headers: Record<string, string> } {
  if (version === "1.0") {
    return {
      headers: { "Content-Type": "application/json", Accept: "application/json", "A2A-Version": "1.0" },
      body: { jsonrpc: "2.0", id, method: "SendMessage", params: { message: { role: "ROLE_USER", parts: [{ text }], messageId } } },
    };
  }
  return {
    // 0.3: an empty A2A-Version header means 0.3; sending it explicitly is harmless and unambiguous.
    headers: { "Content-Type": "application/json", Accept: "application/json", "A2A-Version": "0.3" },
    body: { jsonrpc: "2.0", id, method: "message/send", params: { message: { kind: "message", role: "user", parts: [{ kind: "text", text }], messageId }, metadata: {} } },
  };
}

/** Normalizes TaskState across versions: TASK_STATE_COMPLETED / completed → "completed". */
export const normalizeState = (s: unknown) => (typeof s === "string" ? s.replace(/^TASK_STATE_/, "").toLowerCase().replace(/_/g, "-") : null);

function collectParts(parts: unknown, text: string[], data: unknown[]) {
  for (const p of Array.isArray(parts) ? parts : []) {
    if (!isObj(p)) continue;
    // 1.0: { text } | { data } | { file|raw|url }; 0.3: { kind: "text", text } | { kind: "data", data } | { kind: "file", file }.
    if (typeof p.text === "string") text.push(p.text);
    else if (p.data !== undefined) data.push(p.data);
    else if (p.file !== undefined || p.url !== undefined || p.raw !== undefined) data.push({ file: isObj(p.file) ? { name: p.file.name, mimeType: p.file.mimeType ?? p.file.mediaType } : { url: p.url } });
  }
}

/** Parses a JSON-RPC response body into the outcome (also used by tests). */
export function parseResponse(version: "1.0" | "0.3", httpStatus: number, raw: string, latencyMs: number): A2AOutcome {
  const base = { httpStatus, latencyMs, remoteState: null, taskId: null, contextId: null, text: null, data: [] as unknown[] };
  const fail = (category: ExecutionErrorCategory, message: string, code?: number | string): A2AOutcome => ({ ...base, ok: false, error: { category, message, ...(code !== undefined ? { code } : {}) } });
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    if (httpStatus === 401 || httpStatus === 403) return fail("authentication_required", `The endpoint requires authentication (HTTP ${httpStatus}).`, httpStatus);
    if (httpStatus === 404 || httpStatus === 405) return fail("incompatible_request", `The endpoint did not accept a JSON-RPC POST (HTTP ${httpStatus}).`, httpStatus);
    if (httpStatus >= 500) return fail("remote_error", `The remote server failed (HTTP ${httpStatus}).`, httpStatus);
    return fail("protocol_error", `The endpoint returned a non-JSON response (HTTP ${httpStatus}).`, httpStatus);
  }
  if (!isObj(j) || j.jsonrpc !== "2.0") {
    if (httpStatus === 401 || httpStatus === 403) return fail("authentication_required", `The endpoint requires authentication (HTTP ${httpStatus}).`, httpStatus);
    return fail("protocol_error", "The response is not a JSON-RPC 2.0 message.", httpStatus);
  }
  if (isObj(j.error)) {
    const code = typeof j.error.code === "number" ? j.error.code : undefined;
    const msg = typeof j.error.message === "string" ? j.error.message.slice(0, 300) : "Remote error.";
    const category: ExecutionErrorCategory =
      code === -32009 ? "unsupported_version"
      : code === -32601 || code === -32600 || code === -32602 || code === -32005 ? "incompatible_request"
      : code === -32700 ? "protocol_error"
      : /auth|unauthori[sz]ed|forbidden|credential|api.?key|token/i.test(msg) ? "authentication_required"
      : "remote_error";
    return fail(category, `JSON-RPC error${code !== undefined ? ` ${code}` : ""}: ${msg}`, code);
  }
  if (httpStatus < 200 || httpStatus >= 300) return fail(httpStatus === 401 || httpStatus === 403 ? "authentication_required" : "remote_error", `HTTP ${httpStatus}.`, httpStatus);
  const r = j.result;
  if (!isObj(r)) return fail("protocol_error", "JSON-RPC result is missing.");
  // 1.0 wraps the payload: { task } | { message }. 0.3 returns the object with a kind discriminator.
  const task = version === "1.0" ? (isObj(r.task) ? r.task : null) : r.kind === "task" || isObj(r.status) ? r : null;
  const message = version === "1.0" ? (isObj(r.message) ? r.message : null) : r.kind === "message" || (!task && Array.isArray(r.parts)) ? r : null;
  const text: string[] = [];
  const data: unknown[] = [];
  if (task) {
    for (const a of Array.isArray(task.artifacts) ? task.artifacts : []) if (isObj(a)) collectParts(a.parts, text, data);
    const status = isObj(task.status) ? task.status : {};
    if (isObj(status.message)) collectParts(status.message.parts, text, data);
    const state = normalizeState(status.state);
    const out = {
      ...base,
      remoteState: state,
      taskId: typeof task.id === "string" ? task.id : null,
      contextId: typeof task.contextId === "string" ? task.contextId : null,
      text: text.length ? text.join("\n").slice(0, MAX_TEXT) : null,
      data: JSON.stringify(data).length > MAX_DATA ? [{ truncated: true }] : data,
    };
    if (state === "completed") return { ...out, ok: true, error: null };
    if (state === "input-required") return { ...out, ok: false, error: { category: "input_required", message: "The agent needs more input to continue." } };
    if (state === "auth-required") return { ...out, ok: false, error: { category: "authentication_required", message: "The agent requires authorization to continue (auth-required)." } };
    if (state === "failed" || state === "rejected" || state === "canceled") return { ...out, ok: false, error: { category: "remote_error", message: `The remote task ended in state "${state}".` } };
    return { ...out, ok: false, error: { category: "other", message: `The remote task is not complete (state "${state ?? "unknown"}"); polling is not implemented.` } };
  }
  if (message) {
    collectParts(message.parts, text, data);
    return {
      ...base,
      ok: true,
      remoteState: "message",
      contextId: typeof message.contextId === "string" ? message.contextId : null,
      text: text.length ? text.join("\n").slice(0, MAX_TEXT) : null,
      data: JSON.stringify(data).length > MAX_DATA ? [{ truncated: true }] : data,
      error: null,
    };
  }
  return fail("protocol_error", "JSON-RPC result is neither a Task nor a Message.");
}

/** Sends one blocking message. Never throws; every failure is categorized. */
export async function sendA2AMessage(inv: A2AInvocation, fetchOptions?: SafeFetchOptions): Promise<A2AOutcome> {
  const { body, headers } = buildRequest(inv.version, inv.text, randomUUID(), randomUUID());
  const started = Date.now();
  try {
    const r = await safePostJson(inv.endpoint, JSON.stringify(body), headers, {
      ...fetchOptions,
      timeoutMs: inv.timeoutMs ?? 25_000,
      maxBytes: 1024 * 1024,
      accept: ["application/json", "application/a2a+json", "text/"],
    });
    if (r.status >= 300 && r.status < 400) {
      return { ...emptyOutcome(Date.now() - started, r.status), error: { category: "incompatible_request", message: `The endpoint redirected (HTTP ${r.status}); redirects are not followed for POST.`, code: r.status } };
    }
    return parseResponse(inv.version, r.status, r.body, Date.now() - started);
  } catch (e) {
    const latencyMs = Date.now() - started;
    if (e instanceof AgentifyError) {
      const category: ExecutionErrorCategory =
        e.code === "TIMEOUT" ? "timeout"
        : e.code === "BLOCKED_ADDRESS" || e.code === "UNSUPPORTED_SCHEME" || e.code === "INVALID_URL" ? "network_restriction"
        : e.code === "TOO_LARGE" ? "protocol_error"
        : "endpoint_unavailable";
      return { ...emptyOutcome(latencyMs, null), error: { category, message: e.message, code: e.code } };
    }
    return { ...emptyOutcome(latencyMs, null), error: { category: "other", message: (e as Error).message ?? "Request failed." } };
  }
}

const emptyOutcome = (latencyMs: number, httpStatus: number | null): A2AOutcome => ({ ok: false, httpStatus, latencyMs, remoteState: null, taskId: null, contextId: null, text: null, data: [], error: null });

/** Versions the card advertises for JSON-RPC, best first (used for a single version fallback). */
export function jsonRpcVersions(card: Pick<ExternalCardRecord, "interfaces">, requireHttps = true): { url: string; version: "1.0" | "0.3" }[] {
  const out: { url: string; version: "1.0" | "0.3" }[] = [];
  for (const v of ["1.0", "0.3"] as const) {
    const i = (card.interfaces ?? []).find((x) => x.binding.toUpperCase() === "JSONRPC" && a2aMajorMinor(x.version) === v && (!requireHttps || x.url.startsWith("https://")));
    if (i) out.push({ url: i.url, version: v });
  }
  return out;
}
