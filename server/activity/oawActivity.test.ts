import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../app";
import { createMemoryStore } from "../store/memoryStore";
import { redactSecrets, sanitizeOawActivity } from "./oawActivity";

const NOW = new Date("2026-11-29T12:00:00.000Z");
const ok = (over: Record<string, unknown> = {}) => ({
  eventType: "oaw.peer.network.loaded",
  actor: "OAW runtime",
  target: "CONTINUITY Change Coordinator",
  summary: "Browser fetched and validated CONTINUITY's published network",
  status: "ok",
  networkUrl: "https://toskaman.github.io/continuity-agentic-web/continuity_coordinator?token=abc#x",
  origin: "toskaman.github.io",
  startedAt: "2026-11-29T11:59:59.000Z",
  latencyMs: 812.4,
  ...over,
});

describe("sanitizeOawActivity (OAW browser-runtime evidence)", () => {
  it("whitelists fields, strips query strings and marks the record as browser-runtime OAW", () => {
    const [e] = sanitizeOawActivity({ executionId: "oaw-1234abcd", events: [{ ...ok(), requestText: "my secret plan", authorization: "Bearer x" }] }, "alice", NOW);
    expect(e).toMatchObject({
      executionId: "oaw-1234abcd",
      missionId: "oaw-lab",
      actorUid: "alice",
      eventType: "oaw.peer.network.loaded",
      protocol: "open-agentic-web",
      via: "oaw-browser-runtime",
      networkUrl: "https://toskaman.github.io/continuity-agentic-web/continuity_coordinator",
      endpointDomain: "toskaman.github.io",
      latencyMs: 812,
    });
    expect(JSON.stringify(e)).not.toMatch(/secret plan|Bearer x|token=abc/);
  });

  it("redacts anything shaped like a credential", () => {
    expect(redactSecrets("key sk-test-ABCDEFGH1234 and Bearer abc.def and otk_v1_eu_abcdefgh123")).toBe("key [redacted] and Bearer [redacted] and [redacted]");
    const [e] = sanitizeOawActivity({ executionId: "oaw-1234abcd", events: [ok({ summary: "failed: Bearer sk-live-SECRETSECRET" })] }, "alice", NOW);
    expect(e.summary).not.toContain("SECRET");
  });

  it("rejects unknown event types, bad execution ids and oversized batches", () => {
    expect(() => sanitizeOawActivity({ executionId: "oaw-1234abcd", events: [ok({ eventType: "a2a.request.sent" })] }, "u", NOW)).toThrow(/not an OAW activity type/);
    expect(() => sanitizeOawActivity({ executionId: "plan-123", events: [ok()] }, "u", NOW)).toThrow(/executionId/);
    expect(() => sanitizeOawActivity({ executionId: "oaw-1234abcd", events: Array.from({ length: 81 }, () => ok()) }, "u", NOW)).toThrow(/1–80/);
  });

  it("keeps the browser's order and records AgentPass decisions", () => {
    const events = sanitizeOawActivity({ executionId: "oaw-1234abcd", missionId: "m-1", events: [ok({ eventType: "agentpass.decision", status: "approval_required" }), ok()] }, "u", NOW);
    expect(events[0].authorizationDecision).toBe("approval_required");
    expect(events[1].authorizationDecision).toBeNull();
    expect(events[0].at < events[1].at).toBe(true);
    expect(events[0].missionId).toBe("m-1");
  });
});

describe("POST /api/activity/oaw", () => {
  let api: Server;
  let base: string;
  let store: ReturnType<typeof createMemoryStore>;
  beforeEach(() => {
    store = createMemoryStore();
    api = createApp({ store, verifyToken: async (t) => (t === "token-alice" ? { uid: "alice" } : Promise.reject(new Error("bad"))), publicBaseUrl: "http://localhost:5173" }).listen(0);
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise<void>((r) => api.close(() => r())));

  const post = (body: unknown, token = "token-alice") =>
    fetch(`${base}/api/activity/oaw`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

  it("stores the sanitized trace for the signed-in user only; it never contacts the peer", async () => {
    const res = await post({ executionId: "oaw-abcdef12", events: [ok(), ok({ eventType: "oaw.execution.completed", status: "completed" })] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stored: 2, executionId: "oaw-abcdef12" });
    const listed = (await (await fetch(`${base}/api/activity?executionId=oaw-abcdef12`, { headers: { authorization: "Bearer token-alice" } })).json()) as { events: { eventType: string; actorUid?: string }[] };
    expect(listed.events.map((e: { eventType: string }) => e.eventType)).toEqual(["oaw.peer.network.loaded", "oaw.execution.completed"]);
    expect(listed.events[0].actorUid).toBeUndefined();
  });

  it("requires sign-in and rejects malformed batches", async () => {
    expect((await post({ executionId: "oaw-abcdef12", events: [ok()] }, "nope")).status).toBe(401);
    const bad = await post({ executionId: "oaw-abcdef12", events: [ok({ eventType: "execution.blocked" })] });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { code: string }).code).toBe("INVALID_REQUEST");
  });
});
