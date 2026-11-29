# LifeMission OS — Project State & Claude Handoff

**Status date:** November 29, 2026 (renamed from `LifeMission_OS_PROJECT_STATE_11_28)2026.md`; content unchanged)  
**Purpose:** Living engineering handoff. Read this before making changes.  
**Primary project folder:** `/Users/prashanth/Downloads/LifeMission`  
**Companion docs:** `README.md` (public overview) and `LifeMission_OS_Project_Architecture_Claude_Guide.md` (architecture/build guide)

## 1. Product direction

LifeMission OS is an open agent economy platform with four connected product layers:

1. **LifeMission** — user gives an outcome; LifeMission plans the mission, discovers specialist agents, obtains approvals, invokes agents, and combines results.
2. **AgentMarket** — Firestore-backed registry/marketplace used by both humans and LifeMission for agent discovery.
3. **AgentPass** — verification, permission, authorization, policy and audit control plane.
4. **Agentify** — business onboarding path that analyzes a website, creates or recognizes Open Agentic Web artifacts, verifies them, and publishes them into AgentMarket.

Platform loop:

`Business website → Agentify → AgentMarket → AgentPass → LifeMission → Mission accomplished`

The hackathon objective is not to simulate agents. The strongest proof is discovery and execution of independently hosted third-party agents.

## 2. Current stack

- Frontend: React + Vite + TypeScript
- Backend: Node.js + Express + TypeScript
- Authentication/data: Firebase Authentication + Cloud Firestore
- Hosting target: Firebase Hosting
- Backend deployment target later: Firebase Functions / Google Cloud Functions
- Current backend execution: local laptop is intentionally acceptable during active development
- Registry sources: Open Agentic Web manifests and NANDA Index
- External agent protocols observed: Open Agentic Web, A2A and MCP
- LLM mission decomposition: **LifeMission Planner v1 implemented 2026-11-29** (plan preview only; no automatic execution). See §15–16.
- PostgreSQL, Kubernetes/GKE and unnecessary infrastructure remain deferred

## 3. Agentify — completed/current behavior

Agentify can analyze an existing website and distinguish a site that already publishes its own Open Agentic Web agent from a site that needs a generated companion.

For a natively agentified site such as CONTINUITY, Agentify preserves the publisher's manifest/network/actions rather than replacing them with a generated companion.

Verified CONTINUITY artifacts include:
- Brand: CONTINUITY Change Coordinator
- Network: `continuity_coordinator`
- Front man: `continuity_orchestrator`
- Self-contained browser runtime
- Eight published site actions
- One executable OAW peer network
- Several actions requiring AgentPass/user approval
- Static deployment with direct BYOK
- No public MCP facade

Agentify verification now distinguishes:
- website reachability
- capabilities
- capability review
- published OAW network
- published OAW manifest
- AgentPass record
- network-load test
- runtime
- domain ownership

The network-load test successfully loads the publisher's network from its original URL.

### Pricing policy

Imported third-party agents do not receive invented pricing. If the publisher does not expose pricing, display:

`Pricing not published by provider`

Agentified companions require the business owner to choose:
- Free
- Per task
- Subscription
- Quote required

Server validation enforces positive bounded amounts, currency normalization and subscription intervals. Pricing still needs to be connected to AgentPass budget/mandate enforcement later.

## 4. AgentMarket — completed/current behavior

AgentMarket is now a real Firestore-backed registry rather than only demo cards.

### Source management

The UI supports:
- Add source
- Test source
- Import/Add source
- Sync now
- View agents
- Disable/enable source

Source synchronization retains the publisher's original URLs. A source can be manually re-synchronized to detect new, updated, unchanged, removed and invalid agents.

Duplicate ingestion paths were addressed conceptually so one canonical agent can retain multiple provenance/discovery paths rather than appearing as separate cards.

Existing source behavior:
- Re-import/sync refreshes from original publisher URLs.
- Content hashes and validation results are retained.
- Source health and last-synced state are shown.
- Disabled sources can be re-enabled.
- AgentMarket reads the Firestore registry.
- A source already registered is reported clearly rather than blindly duplicated.

### Real sources currently integrated

1. Open Agentic Web manifest sources such as CONTINUITY.
2. KitScout Open Agentic Web source.
3. **NANDA Index** via a `nanda-registry` source adapter.

The NANDA sync observed:
- 144 index entries checked
- 76 agents resolved
- 66 compatible
- 66 new on initial import
- unsupported and invalid entries reported separately

NANDA listings retain registry identity/evidence and protocol information rather than being converted into fake OAW agents.

### Demo listings

Keep existing demo listings. They remain explicitly labeled as demo/unverified and must not be confused with real registry agents.

## 5. Agent execution readiness — key finding

A large marketplace does not automatically mean agents are executable.

Current classifications need to distinguish:

- `EXECUTABLE_NOW`
- `ADAPTER_REQUIRED`
- `DISCOVERY_ONLY`
- `UNAVAILABLE`

Do not infer execution readiness from registration, reachability, availability or Agent Card validity alone.

### Open Agentic Web

CONTINUITY:
- real independently hosted OAW agent
- publisher network remotely loadable
- one OAW peer network executable
- eight site actions execute on the provider's own page
- useful as an OAW regression/reference integration

KitScout:
- OAW network is remotely loadable/executable
- currently publishes no provider site actions / no callable cross-origin site actions

### NANDA A2A

Searching AgentMarket for `web` returned real NANDA A2A agents including:
- Bot Matchmaker
- Yaya — Yaya Tech

Their A2A Agent Cards validate, but current UI reports:

`Execution adapter not supported (A2A)`

Searching for `execution` returned multiple FaithNet/NANDA A2A agents. Their cards also validate but execution is not yet supported.

### NANDA MCP

Other NANDA listings expose MCP server cards. These can be discovered and validated, but the current LifeMission runtime does not yet have a generic MCP execution adapter.

## 6. Current architectural decision: protocol execution router

Do not write provider-specific integrations for every marketplace agent.

Target architecture:

```
LifeMission
    ↓
AgentMarket
    ↓
AgentPass
    ↓
Execution Router
    ├── Open Agentic Web adapter  [existing path]
    ├── A2A adapter               [IN PROGRESS]
    └── MCP adapter               [next]
```

The router should expose a protocol-neutral execution contract, conceptually:

```
executeAgent({
  agent,
  capability,
  input,
  missionId,
  authorization
})
```

Every real invocation must go through AgentPass and must generate activity/audit events.

## 7. Work currently in progress — A2A adapter

Claude Code is currently implementing the first generic A2A execution adapter.

Requirements given to Claude:

1. Inspect the stored NANDA A2A Agent Cards and determine the protocol/version actually advertised. Do not assume endpoint format.
2. Add explicit execution-readiness classification.
3. Add a protocol-neutral execution router without breaking existing OAW behavior.
4. Implement standards-compatible A2A endpoint resolution, request construction, timeout/error handling and normalized results.
5. Preserve AgentPass authorization before remote execution.
6. Persist execution activity/audit records without secrets or sensitive payloads.
7. Add `GET /api/agents/execution-readiness`.
8. Add a development test path such as `POST /api/agents/:id/test-execution` that uses the same real router and AgentPass path.
9. Update AgentMarket cards to show real states such as `Executable · A2A`, `Adapter required · A2A`, or `Discovery only`.
10. Run one real read-only invocation against a third-party NANDA A2A agent.
11. Do not fake a response if remote execution fails.
12. Regression-test CONTINUITY, KitScout, demos, NANDA sync, discovery and Firestore deduplication.

### Required A2A test report

Claude should report:
- Agent
- Capability
- A2A Agent Card URL
- Resolved endpoint
- Protocol/version
- AgentPass decision
- HTTP/result status
- Latency
- Normalized response
- Firestore activity records created
- Exact failure reason if unsuccessful

## 8. AgentPass — current role

AgentPass is the control plane between discovery and execution.

Current/expected responsibilities:
- identity/evidence evaluation
- capability and effect classification
- user authorization
- read vs write vs transaction policy
- mission/budget mandate checks
- explicit approval for consequential operations
- audit trail

Do not reduce AgentPass to a cosmetic trust badge. Real execution must pass through it.

Domain ownership can remain partially verified for community agents when evidence does not prove ownership by the current LifeMission user.

## 9. Agent Activity — required system behavior

Everything meaningful performed by LifeMission should become a Firestore-backed activity/audit event.

At minimum, real execution events should capture:
- missionId
- agentId
- agentName
- protocol
- capability
- event type
- startedAt
- completedAt
- status
- latencyMs
- authorization decision
- remote endpoint/domain
- structured error category when applicable

Never store secrets, authorization headers or unnecessary sensitive payloads.

The existing Agent Activity screen currently demonstrates the intended trace, but the final implementation must be driven by persisted real activity rather than only demo seed events.

## 10. LifeMission — intentionally next, not yet

The current LifeMission UI contains the relocation demo and a mission input such as:

`Move me from Louisville to Austin next month within a $3,000 setup budget`

The next major work begins only after at least one real third-party execution path is proven.

### Next phase 1 — LLM mission understanding

`Start a mission` and `Build my agent team` should converge on one real mission creation flow.

The user's natural-language goal should be sent through an LLM/inference abstraction to extract structured fields such as:
- intent/outcome
- locations
- dates/time constraints
- budget/currency
- required capabilities/tasks
- preferences/constraints
- sensitive data requirements
- likely approval boundaries

Do not hard-code relocation-only parsing.

### Next phase 2 — dynamic agent discovery/ranking

For each required capability:
1. Query the live AgentMarket Firestore registry.
2. Prefer compatible LifeMission-native agents when appropriate, per current product direction.
3. Consider real community/NANDA/OAW agents.
4. Filter by actual execution readiness.
5. Pass candidates through AgentPass.
6. Rank by capability fit, protocol support, verification/evidence, availability and other defensible signals.
7. Build the mission's agent team dynamically.
8. Never silently substitute demo agents when a flow claims to be live.

Semantic capability matching will be needed because registry terminology does not map cleanly to simple keywords such as `travel`, `housing` or `calendar`.

## 11. Immediate next steps

### Resume checkpoint

When resuming development:

1. **Read this file first.**
2. Inspect the A2A adapter work completed by Claude.
3. Run the A2A real-execution test.
4. Review `/api/agents/execution-readiness`.
5. Confirm at least one third-party A2A agent is genuinely `EXECUTABLE_NOW`.
6. Verify CONTINUITY/OAW behavior still works.
7. Verify Firestore Agent Activity records are created for the real invocation.
8. If A2A succeeds, implement the generic MCP adapter next.
9. After at least one external protocol path is proven, implement LifeMission LLM mission decomposition.
10. Then implement dynamic semantic agent selection/ranking.

### Stop conditions

Do not proceed to claiming live mission orchestration if:
- all candidates are only discoverable
- an adapter is missing
- the external endpoint was not actually invoked
- a response was simulated
- AgentPass was bypassed
- activity/audit events were not persisted

## 12. Development/deployment strategy

Keep the backend local while functionality is changing quickly. This is deliberate.

Current approach:
- React frontend + local Express backend during development
- real Firestore remains the system of record
- validate execution, registry, AgentPass, Agentify and mission behavior locally
- once the flows stabilize, deploy the backend in one focused pass to Firebase Functions / Google Cloud Functions
- then update environment-driven API configuration and run end-to-end hosted regression tests

This avoids repeated deployment/debug cycles while the architecture is still moving.

## 13. Claude Code continuation instruction

At the start of a new Claude Code session, use:

> Read `PROJECT_STATE.md`, `README.md`, and `LifeMission_OS_Project_Architecture_Claude_Guide.md` before making changes. Treat `PROJECT_STATE.md` as the current implementation/handoff state and the architecture guide as the target architecture. Inspect the repository to verify anything that may have changed since the handoff. Do not assume a feature is complete merely because it is described as planned. Continue from the "Resume checkpoint" and report any discrepancy between the documentation and actual code before modifying architecture.

## 14. Documentation rule going forward

Update this document after every meaningful development session with:
- date/time
- feature completed
- files/modules materially changed
- API/schema changes
- Firestore changes
- tests actually run
- real integrations verified
- known failures/blockers
- next exact checkpoint

Keep `README.md` concise and public-facing. Keep detailed architecture in the architecture guide. Keep this file factual, chronological and implementation-focused.

## 15. Session log — 2026-11-29 (A) A2A execution support — COMPLETED

- A2A 1.0 JSON-RPC (`SendMessage`) + A2A 0.3 (`message/send`) adapter with one version fallback; protocol-neutral router `executeAgent()`; readiness classifier (EXECUTABLE_NOW / ADAPTER_REQUIRED / DISCOVERY_ONLY / UNAVAILABLE).
- Live: 68 registry agents → 23 EXECUTABLE_NOW (21 NANDA A2A + CONTINUITY + KitScout). Real invocation of **Bot Matchmaker** (`https://botmatchmaker.com/a2a`, A2A 1.0): HTTP 200, Message result, 1472 ms, 6 `agentActivity` records.
- Files: `server/execution/{readiness,a2aAdapter,router,execution.test}.ts`; endpoints `GET /api/agents/execution-readiness`, `POST /api/agents/:id/execute`, dev-only `POST /api/agents/:id/test-execution`, `GET /api/activity`.

## 16. Session log — 2026-11-29 (B) LifeMission Planner v1 — IMPLEMENTED (plan preview; stops before execution)

### Flow
`mission text → LLM decomposition (validated, 1 repair) → AgentMarket retrieval over Firestore agents (lexical IDF pool, no vector DB) → readiness filter (EXECUTABLE_NOW only) → LLM semantic ranking over a compact candidate list (validated: only server-supplied agent ids) → server selection policy → AgentPass → missions/{id} (PLAN_READY | AWAITING_APPROVAL) → plan preview UI → WAIT`

- Selection policy (server, not LLM): capability-fit score ≥ 0.5 required (no weak picks); AgentPass-denied candidates are never selected; ties (±0.05) broken by verification → AgentPass (allowed before approval) → source (LifeMission-native last). All candidates are EXECUTABLE_NOW, so credential-required, MCP, undeclared-version, unavailable, disabled-source and discovery-only agents are excluded (and counted per task with a reason).
- Planning never contacts a remote agent: the planner has no fetch options and never calls the execution router (`executionStarted: false`).
- Entry points unified: Home "Build my agent team" and top-bar "Start a mission" both land on `/mission` → `MissionPlanner` → `POST /api/missions`. The in-browser demo mission still renders below (labeled demo). `?missionId=` reloads a saved plan.

### Files added
- `shared/missions.ts`: Mission, MissionDecomposition, PlannedTask, PlannedCandidate, badges, statuses.
- `server/planner/llm.ts`: `LlmClient` interface; Anthropic provider (`@anthropic-ai/sdk`, structured outputs, server-side refusal fallback) and OpenAI provider (fetch, `json_schema` strict); `createLlmFromEnv()`.
- `server/planner/schema.ts`: JSON schemas + server validators (`validateDecomposition`, `validateRanking`).
- `server/planner/retrieval.ts`: candidate building, readiness filtering, exclusion reasons, lexical pool, compact representation, badges.
- `server/planner/planner.ts`: `createMissionPlanner()` → `planMission(uid, request)`, `get`, `list`.
- `server/planner/planner.test.ts`: 18 tests (A–M).
- `src/features/lifemission/MissionPlanner.tsx`: planner form and plan preview (tasks, selected agent, protocol, source, readiness, reason, AgentPass, alternatives, proposed team).

### Files modified
`server/app.ts` (mission routes, `llm` dep), `server/index.ts` (LLM from env; logs provider/model only), `server/store/{types,memoryStore,firestoreStore}.ts` (`missions`), `shared/agentify.ts` (mission activity event types; optional `target`, `taskId`, `score`, `source`), `src/services/api/client.ts`, `src/features/lifemission/MissionPage.tsx`, `src/features/home/HomePage.tsx`, `src/features/agentmarket/MarketPage.tsx` (`?q=`), `src/features/activity/ActivityPage.tsx` (planning groups, actor → target), `src/app/App.test.tsx` (+3 tests), `README.md`, `package.json` (`@anthropic-ai/sdk`).

### Firestore
- New collection `missions/{missionId}`: ownerUid, originalRequest, goal, summary, status, tasks[] (spec + selected + alternatives + discovery + note), selectedAgents[], constraints, budget, planner {provider, model, registryAgents, executableAgents}, error, executionStarted, createdAt, updatedAt. Query: `ownerUid ==` (single-field index). Rules: still deny-all to browsers.
- `agentActivity`: planning events with `executionId = plan-<missionId>`: mission.created, mission.planning.started, mission.planning.completed (or mission.planning.failed), agentmarket.discovery.started, agentmarket.discovery.completed, agent.ranked, agent.selected, agentpass.evaluated, mission.plan.ready. Ids, counts, scores, decisions only. No prompts, mission text, LLM output or keys.
- `auditEvents`: `mission.created`.

### API
`POST /api/missions {request}` (rate-limited), `GET /api/missions`, `GET /api/missions/:id`, `GET /api/missions/:id/activity`. Errors: 400 INVALID_MISSION, 503 PLANNER_NOT_CONFIGURED, 502 LLM_UNAVAILABLE, 422 PLANNER_INVALID_OUTPUT / LLM_REFUSED (with missionId; mission saved as FAILED).

### Environment variables (server only)
`LLM_PROVIDER` (anthropic|openai; default: anthropic if `ANTHROPIC_API_KEY`, else openai if `OPENAI_API_KEY`), `LLM_MODEL` (default `claude-opus-5-5` / `gpt-5-mini`), `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`. `npm run dev:api` does not load `.env.local`; export them in the shell that starts the API.

### Tests
247 total (192 server, 55 web) pass; typecheck + production build pass.

### Known limitations
- In the dev environment the only LLM key present (`OPENAI_API_KEY`) is rejected by OpenAI (401 invalid_api_key), so the live LLM run has not happened yet. A valid key is required.
- Lexical pool (top 10 executable per task) feeds the LLM; with ~23 executable agents this covers most of them. Larger registries will need better retrieval (embeddings) later.
- Alternatives are displayed but cannot be swapped in the UI yet.
- Demo agents live only in the browser (`src/demo`), so the planner cannot select them; it only uses the Firestore registry.
- A2A skills carry no declared effect, so every A2A selection shows "Requires your approval".
- The planning request is synchronous (no streaming of stages).

### Next recommended step
Set a valid LLM key, run the first test mission, review the plan. Then: user approval per task → execute the selected tasks through the existing router → aggregate results → mission receipt.


## 17. Session log — 2026-11-29 (C) LifeMission OAW Foundation — IMPLEMENTED (browser-native OAW; no autonomous execution)

### What existed before (verified)
- Server-side only: `server/oaw/validate.ts` (official validator, vendored byte-identical), `server/oaw/existing.ts` (CONTINUITY import from its original URLs), `/oaw/:agentId/*` (Agentify-generated artifacts), and the execution router's "OAW adapter", which **only fetches + validates** the peer network and returns an execution plan ("hand off to the OAW runtime"). It never ran a network. Kept unchanged.
- Browser side: nothing. LifeMission published no manifest/network of its own.

### Official reference used
`cognizant-ai-labs/agentic-web` @ `90d561d6185d3b5625f9d8055da4d259074af745` (2026-11-26), `skills/agentify-website/` (runtime = nsdeploy runtime `53a787c` + agentic-web edits). Model: a site copies `runtime/` unchanged, publishes `agent-manifest.json` + `<network>.network.json` (built from `.hocon` by `scripts/build_network.mjs`) + `links.json` + discovery files; partners go in the front agent's `tools`, `allowed_peers` and `link_labels`. The caller's browser shows a consent card, fetches the partner's files, and runs the partner's network locally on the caller's model router / visitor key. Limits per visitor message: 4 partner calls, 1 per partner, 24 agent calls, 90 s; depth 5.

### LifeMission as an OAW site
| Artifact | Path (dev: `http://localhost:5173`) |
|---|---|
| Manifest | `/agent-manifest.json` (`public/agent-manifest.json`) |
| Network URL | `/lifemission` (file `/lifemission.network.json`, built from `oaw/lifemission.hocon`) |
| Links | `/links.json` |
| Discovery | `/agent-mcp.json`, `/.well-known/nsdeploy.json`, `/.well-known/nsdeploy-agent.json` (written by the official build) |
| Runtime | `/runtime/*` (`public/runtime`, official copy, unmodified; provenance `oaw/PROVENANCE.md`) |

- Network `lifemission`, front agent **`lifemission_orchestrator`** (tools: `mission_planner`, CONTINUITY's network URL), specialist `mission_planner` (mission.plan). Coordination (mission.coordinate) = the partner tool. agent.discover is **not** exposed (AgentMarket needs auth; no bridge action).
- `allowed_peers: ["https://toskaman.github.io"]`, `peer_policy.mode: closed`. No `actions` (so no bridge needed).
- `llm_router`: `base_url: browser://mock, mock: true` (the runtime's built-in deterministic mock: calls each tool once, concatenates results; no LLM) and `byok_router: https://api.otari.ai/api/v1` (used when the visitor supplies a key). `llm_config.model_name: alibaba/qwen3.8-flash` (template default).
- Official build `--check`: OK with 2 warnings: no `cruse` block; `partner_rules` differs from the template only because LifeMission has no `website_<read_action>` to name.
- `firebase.json`: `Access-Control-Allow-Origin: *` on the public OAW files, CSP on `runtime/sandbox-worker.js`; removed the `**/.*` ignore so `.well-known/` deploys. Not deployed.

### Browser runtime integration (`src/oaw/lifemissionOaw.ts`)
- `LifeMissionOaw.init({model, onConsent, onEvent, onPeers})`: imports `/runtime/engine.js`, `trace.js`, `runner.js` from this origin; `new Engine({originUrl, byokKey?, routerOverride?, modelOverride?})`; `engine.loadTop()` loads + validates LifeMission's own manifest/network (same-origin only). A consent handler is mandatory (the runtime auto-allows when headless).
- **`invokeOawPeer(peerNetworkUrl, input, context)`** (generic, any URL): AgentPass decision (fail closed; `approval_required` needs `approvedByUser`) → LifeMission's published `allowed_peers` (`manifestAllowsPeer`) → the runtime's own partner-tool path `dispatchToolCall(ctx, {kind:"remote", url, label})` with the same composition limits as `Engine.runTurn` → consent card → fetch-and-run-locally → nested hops (each with its own card, checked against the caller's `allowed_peers`). This is exactly what the runtime does when a front agent calls a partner tool; LifeMission's orchestrator code (later: the planner) makes the call instead of a model. `Engine.runTurn` (front agent decides) also works with the same network.
- Observed peers come only from the runtime's TraceBus (`remote_fetch`, `remote_call`, `composition_limit`) and the consent hook. Caller attribution = nearest enclosing `remote_call` span.
- Model boundary: the browser runtime calls models from the browser. Runtime mock by default; BYOK key typed in the Lab is kept in memory only and sent only to the chosen router. The server planner's `ANTHROPIC_API_KEY`/`OPENAI_API_KEY` never reach the browser. `invokeOawPeer` never calls Express.

### UI
- **OAW Lab** (`/oaw`, sidebar "OAW Lab", `src/features/oaw/OawLabPage.tsx`): LifeMission OAW status (✓ manifest, ✓ network, ✓ runtime), peer picker from AgentMarket (`type: open-agentic-web` with an executable network capability; default CONTINUITY), publisher origin, protocol, registry network URL, allowed_peers / front-agent tool checks, AgentPass decision, status; request box (default = CONTINUITY's own sample query), model choice (runtime mock / BYOK), approval checkbox, **Run OAW test**, consent card (Allow / Always allow host until reload / Decline), live chain LifeMission ↓ CONTINUITY ↓ peers with status, network files loaded, answer, saved activity.
- Nothing external is contacted on page load (only LifeMission's own files; the page-load probe's consent handler declines).
- Agent Activity: `oaw-` groups are labelled "OAW browser runtime · LifeMission → <peer> · executed in your browser (not the server adapter)".

### Activity events (`agentActivity`, `executionId = oaw-<uuid>`, `via: "oaw-browser-runtime"`, `protocol: open-agentic-web`)
`oaw.runtime.initialized`, `oaw.manifest.loaded`, `oaw.network.loaded`, `oaw.peer.requested`, `agentpass.decision`, `oaw.execution.started`, `oaw.consent.requested`, `oaw.consent.granted` / `oaw.consent.declined`, `oaw.peer.network.loaded` / `oaw.peer.network.failed`, `oaw.peer.observed`, `oaw.peer.skipped`, `oaw.execution.completed` / `oaw.execution.failed`. Fields: actor, target, agentId, agentName, capabilityId, networkUrl (origin+path), endpointDomain, status, errorCategory, startedAt, completedAt, latencyMs. Written by `POST /api/activity/oaw` (auth, rate-limited, ≤80 events, type whitelist, truncation, secret redaction; it never fetches or proxies). No request text, answers, keys or headers.

### AgentPass + consent
AgentPass (LifeMission policy, server `POST /api/agentpass/evaluate`): CONTINUITY's `oaw.continuity-coordinator.network` capability (mode action) → `approval_required`; the Lab requires the approval checkbox; `denied` disables the run and `invokeOawPeer` refuses before any contact. OAW consent (runtime): a card per cross-origin hop before any fetch; Decline sends nothing; "Always allow" lasts until reload. Both must pass.

### Tests (all TESTED WITH MOCK: official runtime under jsdom + stub fetch serving byte-for-byte fixtures at the real URLs)
- `src/oaw/lifemissionOaw.test.ts` (19): A manifest, B network validates (official `validateNetwork`), C/D front agent, runtime copy unmodified, E init (same-origin only; no consent handler → refused), L CONTINUITY loads and runs + nested hops (3 ran, PowerFlow skipped by the 4-call limit), PowerFlow reachable by declining the others, M event order, F generic URL + not-allowed origin refused, H AgentPass denied / missing / approval missing, I decline / throwing handler, K no `/api`, `/oaw` or :8787 requests, N fetch failure / validation failure / invalid input, O BYOK key only to the router, never in events; no request text in events.
- `src/features/oaw/OawLabPage.test.tsx` (4): J nothing contacted on load, G/I/M full run through consent cards with registry URL + saved trace, H blocked, decline.
- `server/activity/oawActivity.test.ts` (6): sanitization, redaction, rejection, ordering, route auth/400, per-user listing.
- Fixtures: `src/oaw/test/fixtures/peers/*` (snapshots of the four peers, 2026-11-29); CONTINUITY fixture re-checked: identical (sha256) to live.
- Totals: **276 tests pass** (web + server; planner, A2A and server OAW suites unchanged and passing); typecheck and production build pass.

### Live integration (VERIFIED AGAINST LIVE PUBLISHER, model = runtime mock)
Real headless Chrome (CDP) on `http://localhost:5173`, running `src/oaw/lifemissionOaw.ts` through the Vite dev server; consent cards answered by the harness (standing in for the user's clicks); every network request logged.
- Run 1 (allow all): LifeMission → CONTINUITY (`https://toskaman.github.io/continuity-agentic-web/continuity_coordinator`) ran; CONTINUITY → MoveCo Express, PermitFlow Civic Prep, HomeConnect Fiber each **loaded and ran in this browser**; PowerFlow Energy's card appeared, then the runtime **skipped** it ("per-query limit of 4 third-party calls"); no PowerFlow request. ~3.5–4.3 s, 18 mock model calls.
- Run 2 (allow only CONTINUITY + PowerFlow): PowerFlow Energy **loaded and ran**; MoveCo/PermitFlow/HomeConnect declined, zero requests to them.
- Run 3 (decline): zero requests to any github.io host.
- Every run: zero requests to `/api`, `/oaw` or `:8787`; no `Authorization` header anywhere; 0 peer requests on page load. Files fetched directly from the publishers (all `Access-Control-Allow-Origin: *`): each site's `agent-manifest.json`, `<network>.network.json`, `links.json`, `bridge/action-bridge.html` (hidden bridge frame; bridges share no actions).
- Each peer network lists CONTINUITY as a partner; the runtime shows a card for that call-back and then skips it ("already consulted") — documented runtime behaviour for sub-path sites.
- Not yet done: a run with a real LLM (needs the user's own provider key in the Lab), and a live run through the React Lab UI (requires sign-in; the UI is covered by mock tests).

### CORS findings
CONTINUITY and all four peers: manifest, network, links.json and bridge serve `Access-Control-Allow-Origin: *` (official `check_partner.mjs --origin http://localhost:5173`: OK for all five). No proxy used. LifeMission's own files: same-origin in dev; Firebase headers added for production callers.

### Known limitations / OAW conformity gaps
- The runtime's limit of 4 partner calls per visitor message means LifeMission → CONTINUITY leaves room for only 3 of CONTINUITY's 4 peers in one message (official behaviour, not changed).
- Default inference is the runtime mock; real reasoning needs a BYOK key (no publisher-funded router).
- No `cruse` (render_cruse/forms) and no site actions/bridge: callers get LifeMission's instructions only; agent.discover is not published.
- LifeMission's network calls a fixed, published partner list (closed policy); a new peer needs a manifest/network update and rebuild (by design of `allowed_peers`).
- Production: `https://<LifeMission host>/lifemission` is not deployed; localhost URLs only work on this machine.
- The Lab's consent card is LifeMission's React card on the runtime's `onConsent` hook, not the runtime's own `ui.js` chat panel.
- Planner integration not wired (by instruction).

### Next checkpoint
Run the OAW Lab once with a real provider key (BYOK) to confirm CONTINUITY and its peers answer under a real model; then wire Planner → (task selects an OAW agent) → AgentPass approval → `invokeOawPeer` → result into the plan, still user-initiated per task.


## 18. Session log — 2026-11-29 (D) End-to-end LifeMission consumer experience — IMPLEMENTED

### Consumer flow (existing screens only; no new mission page)
Platform Home goal → **Build my agent team** → existing LifeMission page → real planner (stages streamed) → real plan (tasks, selected AgentMarket agents, AgentPass) → **Approve & Run** per OAW task (AgentPass approval) → model step (BYOK key in memory, or runtime test model) → runtime consent card per cross-origin hop → official OAW runtime runs the peer network **in the browser** (`invokeOawPeer`) → progress from the runtime trace → results → Mission Receipt. The top bar's **Start a mission** opens the same page/planner. OAW Lab unchanged (consent card moved to `src/components/oaw/ConsentCard.tsx`, same markup).

### Discrepancies found and fixed
- Home called the demo `startMission(goal)`, rewriting the simulated demo mission with the user's real goal: removed. The demo is now behind **View demo mission (simulated)**, labelled Demo, never rendered with a real mission unless opened.
- The planner was one synchronous call (no real progress): `POST /api/missions` with `Accept: application/x-ndjson` streams `{type:"stage", stage, state}` for interpret, discover, readiness, match, authorize, team, then `{type:"result"}` or `{type:"error"}`. Plain JSON still works.
- Planned candidates had no OAW network URL or structured pricing: added `networkUrl` (registry `oaw.networkUrl`) and `pricingInfo` (registry `pricing`, or `unspecified` for external agents).

### Platform Home
Demo metrics replaced by live registry metrics from `GET /api/agents/execution-readiness`: agents discovered (sum of states), executable agents (EXECUTABLE_NOW), protocols represented (distinct protocols), executable Open Agentic Web networks. "—" when the API is unreachable.

### LifeMission page (`MissionPage.tsx`, `MissionPlanner.tsx`, new `RealMission.tsx`)
Existing structure reused: mission title + progress + mission plan (span 2), agent team, agent activity, mission economics, discover-by-capability. Per task: agent, protocol, readiness, verification, why selected, AgentPass, pricing, "How this agent was chosen" (source, fit, alternatives, AgentMarket counts); unassigned → "No executable agent found". A2A selections show "Running A2A agents from a mission is not connected yet" (A2A not expanded). Execution progress, results (normalized answer + runtime excerpts per peer) and the receipt render on the same page. Activity panel = consumer lines derived only from persisted events; links to `/activity?missionId=<id>` (Activity page now filters by `missionId` / `executionId`) and OAW Lab.

### Authorization sequence
Plan (AgentPass evaluated at planning) → user clicks **Approve & Run** (AgentPass approval layer; server AgentPass re-evaluated at that moment via `POST /api/agentpass/evaluate`; `agentpass.approval.granted` event) → OAW consent card for each cross-origin hop (runtime `onConsent`) → runtime fetch-and-run-locally. Declines send nothing; the task shows Not completed / Try again.

### Model boundary
Server planner key stays server-only. OAW runtime model: chosen in the model step on first run (BYOK key, provider URL, model — React state only, never persisted or reported; or the runtime test model, labelled "no AI"). Test asserts no browser source references `process.env` or non-`VITE_` env vars.

### Persistence (`missions/{id}`)
New fields: `results[]` (MissionTaskResult: taskId, agentId/Name, via `oaw-browser-runtime`, executionId, status completed | completed_with_limitations | failed, approvedByUser, agentPassDecision, consent counts, modelMode, modelCalls, networkUrl, hops[] from the runtime trace with runtime answer excerpts ≤300, resultText ≤8000 (owner-only, never in Activity), error, timings) and `receipt`. `POST /api/missions/:id/results` (owner): accepts only the task's selected OAW agent, requires approval when AgentPass requires it, bounds/redacts fields, derives task status from hops, recomputes mission status, builds the receipt once every runnable task has run, writes `mission.result.received` / `mission.receipt.created` (executionId `mission-<id>`). The server never contacts the agent.

### Mission status
Added `COMPLETED_WITH_LIMITATIONS`. `computeMissionStatus`: no results → plan status; a runnable task without a result → AWAITING_APPROVAL; no successful runnable task → FAILED (retryable); every task executable and fully completed → COMPLETED; otherwise COMPLETED_WITH_LIMITATIONS (skipped/declined peers, unassigned or non-runnable tasks). RUNNING is shown in the UI while a task runs (not persisted).

### Receipt (`buildReceipt`, shared)
Mission, status, agents selected, agents contacted, partner networks consulted/completed, skipped (with reason), declined, failed, protocols used, approvals granted, consent cards allowed/declined, tasks not executed (+reason), limitations, duration (sum of task latencies), model calls and model mode, pricing per agent (known/unknown), user budget, known committed cost (0), timestamp. Call-backs to an already-consulted network (each CONTINUITY peer lists CONTINUITY) are not counted as separate peers (`summarizeHops`).

### Pricing / economics (`missionEconomics`, shared)
Budget = the user's (planner extraction). Provider prices only from AgentMarket `pricing`; imported OAW agents and the peer networks that ran (OAW has no pricing field) = "Pricing not published by provider". Authorized and known committed cost are 0 (LifeMission makes no payments). Remaining authority is shown only when every price is known; otherwise "Not calculated — provider pricing unknown" and budget status "Cannot fully evaluate yet". No demo values ($487, $8.40, $2,991.60) in real missions (tested).

### Tests
- `src/features/lifemission/MissionFlow.test.tsx` (6, TESTED WITH MOCK: API mocked, official runtime + snapshot web): plan primary/truthful/no demo, stages only as reported, full approve → model step → consent → browser execution → progress (3 consulted, PowerFlow deferred) → results → receipt → persisted activity/result, decline, BYOK never stored/reported, no server credential in browser code.
- `server/planner/planner.test.ts` (+7): NDJSON stage order, streamed error, OAW selection carries network URL/pricing + economics, result recording → COMPLETED_WITH_LIMITATIONS + receipt + activity (no answer text), invalid results refused, failed then retried, status/economics rules.
- `src/app/App.test.tsx` (+2, 4 updated): live Home metrics, Start a mission uses the same planner; demo tests open the demo first; planner calls carry the stage callback.
- **Totals: 291 tests pass** (web + server; OAW Lab, planner, A2A, server-OAW suites included); typecheck and production build pass.

### Real integration (this session)
- Server planner LLM: still unavailable in this environment (`OPENAI_API_KEY` → 401 invalid_api_key), so **no live planner run**; CONTINUITY was not observed being selected by the live planner.
- Real-registry retrieval (read-only, planner's own code, representative relocation tasks — not planner output): 68 agents, 23 executable; for "Coordinate relocation logistics" CONTINUITY is the top pool candidate (lexical 19.07 vs next 6.36); for "Find housing in Austin" no housing agent exists (pool of generic A2A agents) → expected "No executable agent found" unless the LLM scores one ≥0.5.
- Live browser execution (headless Chrome on localhost:5173, the page's `requestFor` + `invokeOawPeer` + shared receipt code, runtime test model, harness answering consent): LifeMission → CONTINUITY ran; MoveCo, PermitFlow, HomeConnect ran; PowerFlow skipped (runtime limit); status COMPLETED_WITH_LIMITATIONS; 8 consent cards; 18 test-model calls; ~4.4 s; remaining authority not calculated; 0 requests to `/api`/`:8787`; no Authorization headers. The real-provider path was verified manually by the user earlier (10 model calls, ~14.5 s).

### Known limitations
- Live planner not exercised here (server key). The signed-in React page was exercised only in tests (headless runs can't sign in).
- One OAW agent per task; A2A selections are not executed from missions; MCP not implemented.
- The runtime's 4-partner-call limit still leaves one CONTINUITY peer deferred per message.
- Results are browser-reported; the server validates shape and ownership but cannot re-verify a browser run.
- BYOK key must be re-entered after reload (by design).
- Peer names come from each network's manifest brand (e.g. "MoveCo Express Assistant").

### Next checkpoint
With a valid server planner key and a BYOK key, run the relocation mission end to end in the signed-in app and review the planner's selection and the receipt; then decide how to handle deferred peers (e.g. a follow-up "Consult remaining providers" turn within the runtime's limits).


## 19. Session log — 2026-11-29 (E) Protocol-neutral mission execution (A2A + OAW) — IMPLEMENTED

### Verified before changing
- Your live signed-in mission `cea3a62a…` (Firestore, read-only): planner (openai · gpt-5.4-mini) → task_1/task_2 Fodda Research Agent (A2A, not runnable then), task_3 CONTINUITY (OAW). CONTINUITY received the raw planner text ("Book or schedule the selected moving service…", 188 chars), made 2 model calls, 0 nested hops, and answered "Please use the form above with your preferred move date…" — a CRUSE form asking for input that LifeMission dropped and recorded as **completed** (wrong).
- Why no peer hops (evidence, not guesswork): CONTINUITY's published front-agent instructions delegate to `peer_network_specialist` *only "when the visitor asks what MoveCo Express, PermitFlow…, HomeConnect…, or PowerFlow Energy offer"*; when another site calls it, it has no `website_*` tools and its `peer_rules` say to "say what this site can help with". A booking request matches neither, so the model asked for missing details instead. The OAW Lab request ("Ask MoveCo… what relocation services each offers") matches the delegation rule exactly.

### Mission execution router
`executionChannel(task)` (shared): selected agent EXECUTABLE_NOW and not AgentPass-denied → `browser-oaw` (Open Agentic Web with a network URL: official runtime in the browser, unchanged) or `server-a2a` (A2A: the EXISTING execution router + A2A adapter). MCP/other → not runnable ("not supported yet"). The planner stays protocol-neutral.
- `POST /api/missions/:id/tasks/:taskId/execute {approve}` → `planner.executeTask` → `mission.task.execution.requested` → existing `router.executeAgent` (readiness → AgentPass → user approval → `sendA2AMessage`) → normalized mission result. Refusals (`APPROVAL_REQUIRED`, `AGENTPASS_DENIED`, `NOT_EXECUTABLE`) send nothing and store nothing. OAW tasks are refused there (`BROWSER_CHANNEL`).
- Router (additive): `agentpass.approval.granted` after an approved decision and `a2a.execution.started` before the first request. Live order: mission.task.execution.requested → capability.requested → agent.selected → agentpass.decision → agentpass.approval.granted → a2a.execution.started → a2a.request.sent → a2a.response.received → result.accepted/rejected → mission.result.received.

### Normalized result (`MissionTaskResult`, shared)
`{ missionId, taskId, agentId, agentName, protocol, status, result, error, approvedByUser, agentPassDecision, executionId, startedAt, completedAt, durationMs, limitations, pricing, executionEvidence }`; evidence `oaw` {runtime, networkUrl, modelMode, modelCalls, consent, hops, requestedInput} or `a2a` {adapter, version, binding, endpointDomain, method SendMessage, remoteTaskId, remoteState, httpStatus, routerExecutionId}. No keys, headers or request payloads. Older OAW-only records are read via `normalizeTaskResult`.
Task status: completed | completed_with_limitations | **action_required** (agent asked for input/credentials/a consequential step — fail closed) | failed. OAW: `requestedInput` = the runtime result's CRUSE presentation has a form/choice. A2A: remote input-required/pending, or a "completed" answer that asks for credentials (`asksForCredentials`, narrow, downgrade-only).

### Invocation request (`buildInvocationRequest`, both protocols)
Goal, task (intent + description), the user's constraints (location, timing, overall budget), "Prepare options and a plan only. Do not book, hold, purchase, submit or commit anything; the user approves any such step separately.", and "If you work with partner providers or specialist tools, ask the relevant ones what they offer for this task and summarize their answers." Names no agent or peer.

### Human authority
Approve & Run copy: approving lets LifeMission *ask the agent to do this task*; it does not approve bookings/payments/commitments. OAW consent card remains a separate step per hop. action_required results say nothing was booked or paid.

### BYOK
`src/oaw/sessionModel.ts`: the chosen OAW model/key lives in module memory for the page session (reused by later OAW tasks without asking); never in storage, URLs, requests to Express, mission records or activity. OAW Lab unchanged.

### UI
Same LifeMission page: A2A tasks now get Approve & Run (no model step, no browser peer contact); progress per channel; results per task with protocol badge; receipt adds Protocols used, a task list (✓/○/✕ task — agent — protocol), "Partner networks consulted" (names, or None), OAW model calls only when OAW ran.

### Tests (301 pass; typecheck + build pass; bundle has no key values — the only env-var NAME match is inside the official runtime's bundled OpenAI SDK)
- server/planner/planner.test.ts (+8): A2A via existing adapter after approval → mission result + activity order + generic invocation; no approval / AgentPass deny → 0 remote requests, no result; OAW refused server-side; mixed A2A+OAW → COMPLETED, receipt both protocols, no peers claimed without trace, pricing unknown; OAW form → action_required; credential-gated A2A answer → action_required; invocation text; legacy result read.
- src/features/lifemission/MissionFlow.test.tsx (+2): A2A Approve & Run on the server channel then OAW, one receipt; BYOK reused for a second OAW task, never sent to the server or stored.
- server/execution/execution.test.ts: event sequence updated for the two new router events.

### Live verification (this session; registry read from Firestore, mission records in memory only)
- Planner (openai · gpt-5.4-mini, real registry 68/23): goal "Move from Louisville to Austin next month within a $3,000 setup budget"; budget 3000 USD; constraints Louisville to Austin / next month. Tasks: task_1 Compare moving options → Fodda Research Agent (A2A, 0.79); task_2 Plan shipment and logistics → Fodda (A2A, 0.76); task_3 Arrange move booking [action] → CONTINUITY (OAW, 0.88). All AgentPass approval_required; all EXECUTABLE_NOW; all pricing "not published by provider".
- A2A (real, approved): Fodda (mcp.fodda.ai, A2A 0.3, HTTP 200, remote state completed, ~200 ms) answered both tasks: "Fodda A2A endpoint is operational. Provide an API key … for full access … Get a key at https://app.fodda.ai" → recorded **action_required** (credential gate), not success. (An earlier run of the same mission selected Stream Presence for one task: HTTP 200 but "JSON-RPC result is neither a Task nor a Message" → failed.)
- OAW (real headless Chrome, live publisher, new invocation text, **runtime test model**): CONTINUITY → MoveCo, PermitFlow, HomeConnect ran; PowerFlow skipped (runtime limit); 18 test-model calls; 0 requests to /api or :8787. The test model calls every tool, so this does NOT show how a real model responds to the new request.
- Final (computed by the shared receipt code over those live results): COMPLETED_WITH_LIMITATIONS; protocols A2A + Open Agentic Web; agents contacted Fodda, CONTINUITY; partner networks consulted MoveCo, PermitFlow, HomeConnect; PowerFlow skipped; budget $3,000; known cost $0; remaining authority not calculated.
- Not verified: CONTINUITY with a REAL model and the new request (needs your BYOK key in the browser). Inference: the new request asks partners "what they offer", which matches CONTINUITY's delegation rule wording, so delegation is likely but unproven.

### Resume checkpoint
Run the relocation mission in the signed-in app: Approve & Run tasks 1–2 (A2A; expect "Needs more information" from Fodda unless it changes), then task 3 with your BYOK key and check whether CONTINUITY now delegates (trace-derived peers in progress/receipt). Next engineering step: let the user pick an alternative agent for a task whose agent asks for credentials (alternatives are already ranked by the planner).


## 20. Session log — 2026-11-29 (F) Planner ranking robustness + "Try another agent" — IMPLEMENTED

### Root cause of "invalid agent ranking twice … was not in the candidate list for task_2" (proven)
The ranking prompt sent each task's `candidateAgentIds` plus ONE shared `candidates` array (the union of all tasks' pools). Live reproduction (5 planner runs, ids-only diagnostics): every rejected id was a real AgentMarket agent present in that shared array and in ANOTHER task's pool; 3/5 runs leaked, 1/5 failed the whole mission because the retry used the same prompt and leaked again. Not invented ids, not stale ids, not parsing, not task-id mismatch. The failing UI mission (`20ccd866…`) rejected Fodda (`a2a-b6a4274abe2b3d48`) for task_2.

### Fix (validation not weakened)
- Prompt: each task carries ONLY its own candidates (`tasks[].candidates`); no shared list. RANK_SYSTEM says to use ids from that task's own list only.
- `filterRanking` (server/planner/schema.ts): keeps an id only if it is in THAT task's immutable pool; discards and records every other id; `validateRanking` (strict) kept for compatibility.
- Per task: valid candidates remain → use them (warning recorded, no retry). All invalid / missing → ONE stricter retry for just those tasks (lists the rejected ids). Still none → deterministic ranking of the ORIGINAL pool (search-term match, verification, availability, usability; capped 0.85; `rankingSource: "deterministic-fallback"`, task note). A model's empty list ("nothing fits") is respected. Malformed JSON / LLM errors at ranking now fall back instead of failing the mission. No pool → task unassigned ("No executable agent found"), mission still plans.
- Warnings: `mission.planner.warnings` + `mission.planning.warning` activity (task id + agent ids only). Dev-only console diagnostics (`[planner] ranking mission=… attempt=… task sent=[…] returned=[…] rejected=[…]`) when NODE_ENV is not production/test or PLANNER_DEBUG=1; `onDiagnostics` hook for tests.
- Live check after the fix (different multi-task request, planner only, in memory): 4/4 runs, 0 rejected ids, 1 ranking attempt each.

### Mission usability (separate from AgentMarket execution readiness, which is unchanged)
- `credentialRequirement`: REQUIRED (observed credential gate, from `agentObservations/{agentId}` written when an A2A answer asks for a credential), OPTIONAL (card declares optional auth), NONE (OAW network), UNKNOWN.
- `missionUsability`: UNAVAILABLE (not EXECUTABLE_NOW) / REQUIRES_CREDENTIAL / READY. Selection treats REQUIRES_CREDENTIAL as 0.15 lower fit, so an equally capable READY agent wins; it can still win when clearly best. Fodda's card declares no auth, so it becomes REQUIRED only after LifeMission observes its gate (first real run).

### "Try another agent"
`POST /api/missions/:id/tasks/:taskId/select {agentId}` → only an agent in that task's stored `alternatives` (validated at planning from its own pool; never a new LLM call) → readiness + AgentPass re-evaluated on the current record → task switched (previous agent kept as an alternative; previous result moved to `supersededResults`; receipt cleared; `mission.task.agent.changed`). Then the normal Approve & Run router: A2A → existing adapter, OAW → browser runtime. UI: "Needs API credential" badge, disabled "Provide credential" (no vault yet), "Try another agent" listing protocol, readiness, verification, credential requirement, AgentPass, pricing, why it matched.

### Tests: 310 pass (typecheck + build pass; no key values in dist)
server/planner/planner.test.ts (+9; 1 rewritten: invented ids now fall back instead of failing): cross-task id rejected with distinct pools, [valid, invalid, valid], all-invalid → strict retry, retry invalid → deterministic fallback from the original pool only, malformed twice → fallback, no candidates → unassigned, credential gate → action_required + observation + READY preferred next time, Try another agent restricted to validated candidates + AgentPass re-check + existing A2A adapter, OAW alternative → browser channel. src/features/lifemission/MissionFlow.test.tsx (+1): credential gate UI, alternatives only from the task's list, switching to OAW runs in the browser runtime.

### Running now
API `http://localhost:8787` (`npx tsx watch --env-file=.env.local server/index.ts`, planner openai · gpt-5.4-mini, health OK); frontend `http://localhost:5173` (Vite, /api proxied).

### Resume checkpoint
User runs the relocation mission manually with their own browser provider key. Check: no ranking failure; Fodda tasks show Needs more information + Needs API credential; Try another agent; CONTINUITY delegation with the new invocation request (trace-derived peers).
