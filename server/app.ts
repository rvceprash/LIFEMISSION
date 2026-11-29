import express, { type NextFunction, type Request, type Response } from "express";
import type { AgentCapability, AnalyzeStreamEvent, DiscoveryCandidate, OawArtifacts, RegistryAgent } from "../shared/agentify";
import { AgentifyError } from "./net/errors";
import { EXTERNAL_UNSPECIFIED_PRICING } from "../shared/agentify";
import { createAgentifyService, HttpError, type ServiceDeps } from "./agentify/service";
import { serveArtifact } from "./agentify/generate";
import { evaluateCapability } from "./agentpass/policy";
import { createSourceService } from "./registry/sources";
import { isDiscoverable } from "./registry/externalAgents";
import { classifyExecution } from "./execution/readiness";
import { createExecutionRouter } from "./execution/router";
import type { ExecutionReadinessState } from "../shared/agentify";
import type { AgentSource } from "../shared/sources";
import { missionResults, type Mission, type PlanningStreamEvent } from "../shared/missions";
import { createMissionPlanner, PlannerError } from "./planner/planner";
import type { LlmClient } from "./planner/llm";
import { OawActivityError, sanitizeOawActivity } from "./activity/oawActivity";

export type VerifyToken = (idToken: string) => Promise<{ uid: string }>;

export interface AppDeps extends ServiceDeps {
  /** POST /api/agents/:id/test-execution. Default: on unless NODE_ENV=production. */
  enableTestExecution?: boolean;
  a2aTimeoutMs?: number;
  /** NANDA sources require HTTPS; tests relax this for a local fixture server. */
  requireHttps?: boolean;
  sleep?: (ms: number) => Promise<void>;
  verifyToken: VerifyToken;
  /** Mission planner LLM (server-side only). null/undefined: planning returns 503 PLANNER_NOT_CONFIGURED. */
  llm?: LlmClient | null;
  /** Max analyze requests per user per minute (analysis performs outbound fetches). */
  analyzeRateLimit?: number;
}

type AuthedRequest = Request & { uid?: string };

/** Registry record as returned to browsers: no owner uid, no stored artifacts. */
function toPublic(agent: RegistryAgent & { artifacts?: unknown }, viewerUid?: string) {
  const { ownerUid, artifacts: _artifacts, ...rest } = agent;
  // importedBy is a uid: never expose it.
  const oaw = rest.oaw ? { ...rest.oaw, importedBy: "" } : rest.oaw;
  if (rest.registrySources) rest.registrySources = rest.registrySources.map((p) => ({ ...p, addedBy: "" }));
  // Records from before pricing existed: imports are known to be unspecified; others stay unset.
  const pricing = rest.pricing ?? (rest.type === "open-agentic-web" ? EXTERNAL_UNSPECIFIED_PRICING : undefined);
  // External agents belong to their publisher, never to the LifeMission account that listed them.
  const ownedByYou = rest.source !== "external" && !!viewerUid && ownerUid === viewerUid;
  return { ...rest, ...(oaw !== undefined ? { oaw } : {}), ...(pricing ? { pricing } : {}), ownerUid: "", ownedByYou };
}

function sourceToPublic(s: AgentSource, viewerUid?: string) {
  const { createdBy, ...rest } = s;
  return { ...rest, createdBy: "", ownedByYou: !!viewerUid && createdBy === viewerUid };
}

function matchesText(agent: RegistryAgent, q: string): boolean {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = [agent.name, agent.providerName, agent.description, agent.sourceWebsite, agent.type, agent.integrationLevel, ...agent.capabilities.flatMap((c) => [c.id, c.name, c.mode])]
    .join(" ")
    .toLowerCase();
  return terms.every((t) => hay.includes(t));
}

const CAPABILITY_ID = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*){1,4}$/;

export function createApp(deps: AppDeps) {
  const app = express();
  const service = createAgentifyService(deps);
  const sources = createSourceService(deps);
  const router = createExecutionRouter({
    store: deps.store,
    fetchOptions: deps.fetchOptions,
    now: deps.now,
    a2aTimeoutMs: deps.a2aTimeoutMs,
    requireHttps: deps.requireHttps,
    disabledSources: () => sources.disabledIds(),
    oawExecutionPlan: (uid, agentId, capabilityId) => service.executionPlan(uid, agentId, capabilityId),
  });
  const store = deps.store;
  const planner = createMissionPlanner({ store, llm: deps.llm ?? null, now: deps.now, requireHttps: deps.requireHttps, disabledSources: () => sources.disabledIds(), executeAgent: (r) => router.executeAgent(r) });
  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));

  // ---------- Public Open Agentic Web artifacts (CORS, no credentials) ----------
  app.get("/oaw/:agentId/:file", async (req, res) => {
    res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60", "X-Content-Type-Options": "nosniff" });
    const agent = (await store.agents.get(String(req.params.agentId))) as (RegistryAgent & { artifacts?: OawArtifacts }) | null;
    if (!agent || agent.status !== "PUBLISHED" || !agent.artifacts) return void res.status(404).json({ error: "Not found" });
    const body = serveArtifact(agent.artifacts, String(req.params.file));
    if (!body) return void res.status(404).json({ error: "Not found" });
    res.type("application/json").send(body);
  });

  app.get("/api/health", (_req, res) => void res.json({ ok: true }));

  // ---------- Auth: verify Firebase ID token; uid comes only from the verified token ----------
  const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return void res.status(401).json({ code: "UNAUTHENTICATED", message: "Sign in required." });
    try {
      req.uid = (await deps.verifyToken(token)).uid;
      next();
    } catch (e) {
      // Log only the error code/message (never the token) so infra problems such as missing
      // ADC quota projects are diagnosable instead of looking like an expired session.
      const err = e as { code?: string; message?: string };
      console.warn(`[auth] token verification failed: ${err.code ?? "unknown"} ${String(err.message ?? "").slice(0, 200)}`);
      res.status(401).json({ code: "UNAUTHENTICATED", message: "Your session is invalid or expired. Sign in again." });
    }
  };
  app.use("/api", requireAuth);

  const hits = new Map<string, number[]>();
  const limit = deps.analyzeRateLimit ?? 10;
  const rateLimited = (uid: string) => {
    const t = Date.now();
    const recent = (hits.get(uid) ?? []).filter((x) => t - x < 60_000);
    recent.push(t);
    hits.set(uid, recent);
    return recent.length > limit;
  };

  // ---------- Agentify ----------
  app.post("/api/agentify/analyze", async (req: AuthedRequest, res) => {
    const uid = req.uid!;
    const { url, businessDescription, demo } = req.body ?? {};
    if (rateLimited(uid)) return void res.status(429).json({ code: "RATE_LIMITED", message: "Too many analyses. Wait a minute and try again." });
    if (!demo && (typeof url !== "string" || !url.trim())) return void res.status(400).json({ code: "INVALID_URL", message: "Enter a website address." });

    const stream = String(req.get("accept") ?? "").includes("application/x-ndjson");
    const send = (e: AnalyzeStreamEvent) => res.write(`${JSON.stringify(e)}\n`);
    if (stream) {
      res.status(200).set({ "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" });
      res.flushHeaders();
    }
    try {
      const draft = await service.analyze(
        { uid, url: String(url ?? ""), businessDescription: typeof businessDescription === "string" ? businessDescription : "", demo: demo === true },
        (stage) => stream && send({ type: "stage", stage }),
      );
      if (stream) {
        send({ type: "result", draft });
        res.end();
      } else res.json({ draft });
    } catch (e) {
      const err = e instanceof AgentifyError ? { code: e.code, message: e.message } : { code: "UNREACHABLE" as const, message: "Website could not be verified." };
      if (!(e instanceof AgentifyError)) console.error("[agentify] analyze failed", (e as Error).message);
      if (stream) {
        send({ type: "error", ...err });
        res.end();
      } else res.status(422).json(err);
    }
  });

  const draftRoute = (fn: (uid: string, id: string, body: Record<string, unknown>) => Promise<unknown>) => async (req: AuthedRequest, res: Response) => {
    try {
      res.json(await fn(req.uid!, String(req.params.id), req.body ?? {}));
    } catch (e) {
      if (e instanceof HttpError) return void res.status(e.status).json({ code: e.code, message: e.message });
      console.error("[agentify] draft route failed", (e as Error).message);
      res.status(500).json({ code: "INTERNAL", message: "Something went wrong." });
    }
  };
  app.get("/api/agentify/drafts/:id", draftRoute(async (uid, id) => ({ draft: await service.get(uid, id) })));
  app.patch(
    "/api/agentify/drafts/:id",
    draftRoute(async (uid, id, body) => ({
      draft: await service.update(uid, id, {
        capabilities: Array.isArray(body.capabilities) ? (body.capabilities as { id: string; accepted?: boolean; description?: string }[]).slice(0, 50) : undefined,
        reviewed: typeof body.reviewed === "boolean" ? body.reviewed : undefined,
        pricing: body.pricing,
      }),
    })),
  );
  app.post("/api/agentify/drafts/:id/test", draftRoute(async (uid, id) => ({ draft: await service.test(uid, id) })));
  app.post("/api/agentify/drafts/:id/publish", draftRoute(async (uid, id) => ({ agent: toPublic(await service.publish(uid, id), uid) })));

  // ---------- AgentMarket registry ----------
  app.get("/api/agents", async (req: AuthedRequest, res) => {
    const q = String(req.query.q ?? "").trim().slice(0, 200);
    const capability = String(req.query.capability ?? "").trim();
    const mine = req.query.mine === "1";
    let agents: RegistryAgent[];
    const sourceId = String(req.query.sourceId ?? "").trim();
    if (mine) agents = (await store.agents.findByOwner(req.uid!)).filter((a) => a.source !== "external");
    else if (/^src-[0-9a-f]{16}$/.test(sourceId)) agents = await store.agents.findBySource(sourceId);
    else if (capability && CAPABILITY_ID.test(capability)) agents = await store.agents.findPublishedByCapability(capability, 50);
    else if (q && CAPABILITY_ID.test(q)) agents = await store.agents.findPublishedByCapability(q, 50);
    else agents = await store.agents.listPublished(100);
    if (q && !CAPABILITY_ID.test(q)) agents = agents.filter((a) => matchesText(a, q));
    if (req.query.type) agents = agents.filter((a) => a.type === req.query.type);
    if (req.query.verificationStatus) agents = agents.filter((a) => a.verificationStatus === req.query.verificationStatus);
    const disabled = await sources.disabledIds();
    res.json({ agents: agents.map((a) => ({ ...toPublic(a, req.uid), executionState: classifyExecution(a, disabled, { requireHttps: deps.requireHttps }) })) });
  });

  // LifeMission → external network: load an imported agent's network from its ORIGINAL URL.
  // Execution contract: AgentMarket record → freshness → ORIGINAL network → AgentPass. Nothing is invoked here.
  app.post(
    "/api/agents/:id/execution-plan",
    draftRoute(async (uid, id, body) => ({ plan: await service.executionPlan(uid, id, typeof body.capabilityId === "string" ? body.capabilityId.slice(0, 200) : undefined) })),
  );

  // ---------- LifeMission discovery: same registry, by capability ----------
  app.get("/api/discovery", async (req: AuthedRequest, res) => {
    const capability = String(req.query.capability ?? "").trim();
    if (!CAPABILITY_ID.test(capability)) return void res.status(400).json({ code: "INVALID_CAPABILITY", message: "Use a capability id such as travel.flight.search." });
    const executableOnly = req.query.executableOnly === "1";
    const agents = await store.agents.findPublishedByCapability(capability, 50);
    const disabled = await sources.disabledIds();
    const candidates: DiscoveryCandidate[] = agents
      // Excludes removed, invalid, failed, unverified, unavailable and disabled-source agents (records are kept).
      .filter((a) => isDiscoverable(a, disabled).ok)
      .map((a) => {
        const cap = a.capabilities.find((c) => c.id === capability) as AgentCapability;
        return {
          agent: { id: a.id, name: a.name, providerName: a.providerName, sourceWebsite: a.sourceWebsite, type: a.type, integrationLevel: a.integrationLevel, verificationStatus: a.verificationStatus, networkUrl: a.networkUrl, manifestUrl: a.manifestUrl },
          capability: { id: cap.id, name: cap.name, mode: cap.mode, requiresApproval: cap.requiresApproval, executable: cap.executable, readiness: cap.readiness, confidence: cap.confidence, ...(cap.execution ? { execution: cap.execution } : {}) },
          agentPass: evaluateCapability(a, { capabilityId: capability }),
        };
      })
      .filter((c) => !executableOnly || c.capability.executable)
      .sort((a, b) => Number(b.capability.executable) - Number(a.capability.executable) || b.capability.confidence - a.capability.confidence);
    res.json({ capability, candidates });
  });

  // ---------- AgentMarket sources (manual sync; all fetching is server-side) ----------
  const route = (fn: (req: AuthedRequest) => Promise<unknown>, limited = false) => async (req: AuthedRequest, res: Response) => {
    if (limited && rateLimited(req.uid!)) return void res.status(429).json({ code: "RATE_LIMITED", message: "Too many requests. Wait a minute and try again." });
    try {
      res.json(await fn(req));
    } catch (e) {
      if (e instanceof HttpError) return void res.status(e.status).json({ code: e.code, message: e.message });
      console.error("[sources] route failed", (e as Error).message);
      res.status(500).json({ code: "INTERNAL", message: "Something went wrong." });
    }
  };
  app.get("/api/agent-sources", route(async (req) => ({ sources: (await sources.list()).map((x) => sourceToPublic(x, req.uid)) })));
  app.post("/api/agent-sources/test", route(async (req) => ({ result: await sources.test(req.body ?? {}) }), true));
  app.post("/api/agent-sources/preview", route(async (req) => ({ preview: await sources.preview(req.body ?? {}) }), true));
  app.post(
    "/api/agent-sources",
    route(async (req) => {
      const r = await sources.add(req.uid!, req.body ?? {});
      return { source: sourceToPublic(r.source, req.uid), sync: r.sync };
    }, true),
  );
  app.post("/api/agent-sources/:id/sync", route(async (req) => ({ sync: await sources.sync(req.uid!, String(req.params.id)) }), true));
  app.patch(
    "/api/agent-sources/:id",
    route(async (req) => {
      if (typeof req.body?.enabled !== "boolean") throw new HttpError(400, "INVALID_REQUEST", "enabled must be true or false.");
      return { source: sourceToPublic(await sources.setEnabled(req.uid!, String(req.params.id), req.body.enabled), req.uid) };
    }),
  );

  app.delete("/api/agents/:id/agentify-import", draftRoute(async (uid, id) => ({ agent: toPublic(await service.withdrawImport(uid, id), uid) })));

  // ---------- Execution (router → AgentPass → protocol adapter) ----------
  app.get(
    "/api/agents/execution-readiness",
    route(async () => {
      const disabled = await sources.disabledIds();
      const groups: Record<ExecutionReadinessState, { id: string; name: string; protocol: string | null; adapter: string | null; endpointDomain: string | null; reasons: string[] }[]> = {
        EXECUTABLE_NOW: [],
        ADAPTER_REQUIRED: [],
        DISCOVERY_ONLY: [],
        UNAVAILABLE: [],
      };
      for (const a of await store.agents.listAll(2000)) {
        const r = classifyExecution(a, disabled, { requireHttps: deps.requireHttps });
        groups[r.state].push({ id: a.id, name: a.name, protocol: r.protocol, adapter: r.adapter, endpointDomain: r.endpoint ? new URL(r.endpoint).host : null, reasons: r.reasons });
      }
      return { counts: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])), groups };
    }),
  );

  const execute = (missionOf: (req: AuthedRequest) => string) =>
    route(async (req) => {
      const agent = await store.agents.get(String(req.params.id));
      if (!agent || agent.status !== "PUBLISHED") throw new HttpError(404, "NOT_FOUND", "Agent not found.");
      const body = req.body ?? {};
      const capabilityId =
        typeof body.capabilityId === "string" && body.capabilityId
          ? body.capabilityId.slice(0, 200)
          : (agent.capabilities.find((c) => c.executable && c.mode === "read") ?? agent.capabilities.find((c) => c.executable) ?? agent.capabilities[0])?.id ?? "";
      return {
        result: await router.executeAgent({
          agent,
          capabilityId,
          input: { message: typeof body.message === "string" ? body.message : "" },
          missionId: missionOf(req),
          authorization: { uid: req.uid!, approved: body.approve === true },
        }),
      };
    }, true);
  app.post("/api/agents/:id/execute", execute((req) => (typeof req.body?.missionId === "string" && req.body.missionId ? req.body.missionId.slice(0, 100) : "adhoc")));
  // Development helper: the SAME router/AgentPass/adapters, without creating a mission.
  if (deps.enableTestExecution ?? process.env.NODE_ENV !== "production") {
    app.post("/api/agents/:id/test-execution", execute(() => `test-${new Date().toISOString().slice(0, 10)}`));
  }
  app.get(
    "/api/activity",
    route(async (req) => {
      const executionId = String(req.query.executionId ?? "");
      const events = executionId ? (await store.activity.listForExecution(executionId)).filter((e) => e.actorUid === req.uid) : await store.activity.listForUser(req.uid!, 200);
      return { events: events.map(({ actorUid: _u, ...rest }) => rest) };
    }),
  );

  // OAW BROWSER runtime evidence. The peer networks already ran in the user's browser via the official
  // runtime; this only persists the sanitized trace. It never fetches, proxies or executes a peer.
  app.post(
    "/api/activity/oaw",
    route(async (req) => {
      let events;
      try {
        events = sanitizeOawActivity(req.body, req.uid!, deps.now?.() ?? new Date());
      } catch (e) {
        if (e instanceof OawActivityError) throw new HttpError(400, "INVALID_REQUEST", e.message);
        throw e;
      }
      for (const e of events) await store.activity.append(e);
      return { stored: events.length, executionId: events[0].executionId };
    }, true),
  );

  // ---------- LifeMission missions: ONE planning service for every entry point ----------
  // Planning never executes an agent; it returns a plan for the user to inspect (PLAN_READY / AWAITING_APPROVAL).
  const missionToPublic = ({ ownerUid: _o, ...m }: Mission) => ({ ...m, results: missionResults(m) });
  const missionRoute = (fn: (req: AuthedRequest) => Promise<unknown>, limited = false) => async (req: AuthedRequest, res: Response) => {
    if (limited && rateLimited(req.uid!)) return void res.status(429).json({ code: "RATE_LIMITED", message: "Too many missions. Wait a minute and try again." });
    try {
      res.json(await fn(req));
    } catch (e) {
      if (e instanceof PlannerError) return void res.status(e.status).json({ code: e.code, message: e.message, ...(e.missionId ? { missionId: e.missionId } : {}) });
      console.error("[missions] route failed", (e as Error).message);
      res.status(500).json({ code: "INTERNAL", message: "Something went wrong." });
    }
  };
  app.post("/api/missions", async (req: AuthedRequest, res: Response) => {
    // Accept: application/x-ndjson streams the planner's REAL stages, then the mission (same pattern as Agentify).
    if (!String(req.get("accept") ?? "").includes("application/x-ndjson")) {
      return missionRoute(async (r) => ({ mission: missionToPublic(await planner.planMission(r.uid!, r.body?.request)) }), true)(req, res);
    }
    if (rateLimited(req.uid!)) return void res.status(429).json({ code: "RATE_LIMITED", message: "Too many missions. Wait a minute and try again." });
    res.status(200).set({ "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" });
    res.flushHeaders();
    const send = (e: PlanningStreamEvent) => res.write(`${JSON.stringify(e)}\n`);
    try {
      const m = await planner.planMission(req.uid!, req.body?.request, (stage, state) => send({ type: "stage", stage, state }));
      send({ type: "result", mission: missionToPublic(m) });
    } catch (e) {
      if (e instanceof PlannerError) send({ type: "error", status: e.status, code: e.code, message: e.message, ...(e.missionId ? { missionId: e.missionId } : {}) });
      else {
        console.error("[missions] plan failed", (e as Error).message);
        send({ type: "error", status: 500, code: "INTERNAL", message: "Something went wrong." });
      }
    }
    res.end();
  });
  // Mission execution router, server channel (A2A via the existing adapter). OAW tasks run in the browser instead.
  app.post(
    "/api/missions/:id/tasks/:taskId/execute",
    missionRoute(async (req) => ({ mission: missionToPublic(await planner.executeTask(req.uid!, String(req.params.id), String(req.params.taskId), req.body?.approve === true)) }), true),
  );
  // "Try another agent": only one of the task's own validated ranked candidates; AgentPass re-evaluated.
  app.post(
    "/api/missions/:id/tasks/:taskId/select",
    missionRoute(async (req) => ({ mission: missionToPublic(await planner.selectAlternative(req.uid!, String(req.params.id), String(req.params.taskId), req.body?.agentId)) })),
  );
  // Browser-reported result of an OAW task (the runtime ran in the user's browser; this only stores it).
  app.post("/api/missions/:id/results", missionRoute(async (req) => ({ mission: missionToPublic(await planner.recordResult(req.uid!, String(req.params.id), req.body)) })));
  app.get("/api/missions", missionRoute(async (req) => ({ missions: (await planner.list(req.uid!)).map(missionToPublic) })));
  app.get("/api/missions/:id", missionRoute(async (req) => ({ mission: missionToPublic(await planner.get(req.uid!, String(req.params.id))) })));
  app.get(
    "/api/missions/:id/activity",
    missionRoute(async (req) => {
      const m = await planner.get(req.uid!, String(req.params.id));
      // Planning (plan-<id>), browser OAW runs (oaw-<uuid>, missionId = id) and results (mission-<id>).
      const planning = await store.activity.listForExecution(`plan-${m.id}`);
      const rest = (await store.activity.listForUser(req.uid!, 500)).filter((e) => e.missionId === m.id && !e.executionId.startsWith("plan-"));
      return { events: [...planning, ...rest].filter((e) => e.actorUid === req.uid).sort((a, b) => a.at.localeCompare(b.at)).map(({ actorUid: _u, ...r }) => r) };
    }),
  );

  // ---------- AgentPass: authoritative policy decision ----------
  app.post("/api/agentpass/evaluate", async (req: AuthedRequest, res) => {
    const { agentId, capabilityId, amount } = req.body ?? {};
    if (typeof agentId !== "string" || typeof capabilityId !== "string") return void res.status(400).json({ code: "INVALID_REQUEST", message: "agentId and capabilityId are required." });
    const agent = await store.agents.get(agentId);
    const evaluation = evaluateCapability(agent, { capabilityId, amount: typeof amount === "number" ? amount : undefined });
    await store.audit.append({ type: "agentpass.evaluated", actorUid: req.uid!, subjectId: agentId, detail: { capabilityId, decision: evaluation.decision }, at: new Date().toISOString() });
    res.json({ evaluation });
  });

  return app;
}
