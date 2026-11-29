# LifeMission OS

React + Vite + TypeScript conversion of the approved clickable prototype
(`222LifeMission_OS_Clickable_Prototype.html`, kept unchanged as the design baseline).
Architecture and requirements: `LifeMission_OS_Project_Architecture_Claude_Guide.md`.

## Setup

```bash
npm install
cp .env.example .env.local   # then fill in the Firebase web config
npm run dev
```

`.env.local` must use the `VITE_FIREBASE_*` names from `.env.example`; Vite only
exposes `VITE_`-prefixed variables to the browser. Never put server secrets
(Amadeus client secret, service accounts) in `VITE_*` variables.

## Authentication

Sign-in is required: `/login` is the landing page and every other route is gated by
`src/app/RequireAuth.tsx`. Signing out (sidebar, under Agent Activity) returns to `/login`
and resets the in-browser demo state. Google and Email/Password must be enabled in
Firebase Console → Authentication → Sign-in method.

This gate is client-side UX only. Protecting real data still requires backend ID-token
verification and Firestore Security Rules (guide §7.1–7.2).

## Backend API (Agentify, AgentMarket registry, AgentPass)

```bash
gcloud auth application-default login   # once; Admin SDK uses Application Default Credentials
gcloud auth application-default set-quota-project lifemissionos   # else token checks fail with 401
npm run dev:api                         # Express on :8787; Vite proxies /api and /oaw to it
```

Server env vars (names only; all optional for local dev): `FIREBASE_PROJECT_ID`,
`GOOGLE_APPLICATION_CREDENTIALS`, `PORT`, `PUBLIC_BASE_URL`. Mission planner LLM (server only, never `VITE_*`):
`LLM_PROVIDER` (`anthropic` | `openai`), `LLM_MODEL`, `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, optional `OPENAI_BASE_URL`. Frontend: `VITE_API_BASE_URL`
(only when the API is not same-origin).

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /api/agentify/analyze` | ID token | SSRF-safe fetch → **probe for the site's own OAW agent** → (only if none) analyze → discover → generate → validate (NDJSON stages) |
| `PATCH /api/agentify/drafts/:id` | owner | accept/remove capabilities, edit descriptions, confirm review |
| `POST /api/agentify/drafts/:id/test` | owner | load the OAW network like a peer runtime |
| `POST /api/agentify/drafts/:id/publish` | owner | re-validate, write `agents/{id}` (existing agentic sites: **import** with the publisher's original URLs) |
| `POST /api/agents/:id/resolve` | ID token | load an imported agent's network from its original URL, like a peer runtime |
| `GET /api/agents?q=&mine=1` | ID token | AgentMarket registry (capability id → array-contains query) |
| `GET /api/discovery?capability=` | ID token | LifeMission discovery + server AgentPass decision |
| `POST /api/agentpass/evaluate` | ID token | authoritative policy decision |
| `GET /api/agents/execution-readiness` | ID token | every agent grouped EXECUTABLE_NOW / ADAPTER_REQUIRED / DISCOVERY_ONLY / UNAVAILABLE, with reasons |
| `POST /api/agents/:id/execute` | ID token | execution router → AgentPass (+ `approve: true`) → OAW or A2A adapter; writes `agentActivity` |
| `POST /api/agents/:id/test-execution` | ID token, dev only | same router without a mission (disabled when `NODE_ENV=production`) |
| `GET /api/activity` | ID token | your execution and mission-planning activity records |
| `POST /api/activity/oaw` | ID token | stores the sanitized trace of an OAW run that happened **in the browser** (never fetches or proxies a peer) |
| `POST /api/missions` | ID token | (`Accept: application/x-ndjson` streams the real planning stages) LifeMission Planner: LLM decomposition → AgentMarket retrieval → readiness filter → LLM ranking (validated) → AgentPass → plan saved to `missions/{id}`. **Never executes an agent.** |
| `GET /api/missions`, `GET /api/missions/:id` | owner | your missions / one mission plan |
| `GET /api/missions/:id/activity` | owner | the mission's activity (planning, browser OAW runs, results) |
| `POST /api/missions/:id/results` | owner | stores a task result produced by the **browser** OAW runtime; recomputes status and the Mission Receipt (never contacts the agent) |
| `GET /oaw/:agentId/{agent-manifest.json,links.json,<network>.network.json}` | public, CORS | published OAW artifacts |

Firestore (`firestore.rules`, `firestore.indexes.json`): browsers have no direct access; the backend
is the only reader/writer. Collections: `agentifyJobs`, `agents`, `verifications`, `auditEvents`, `agentSources`, `agentArchive`, `agentActivity`, `missions`.

**Existing agentic sites.** If a website already publishes `agent-manifest.json` (checked in the page's own
directory, then each parent directory, so sub-path sites such as GitHub Pages are found), Agentify reads and
validates the site's manifest, every network, peers, actions (module read as text, never executed), bridge and
deployment, and offers **Import to AgentMarket** as type `open-agentic-web`. It never generates a replacement
companion; publishing a companion for such a site is refused (409). Regression test: `server/oaw/existing.test.ts`
(CONTINUITY snapshot in `server/test/fixtures/continuity/`).

**LifeMission as an OAW site.** LifeMission publishes `/agent-manifest.json`, network `/lifemission`
(`/lifemission.network.json`, front agent `lifemission_orchestrator`, built from `oaw/lifemission.hocon`), `/links.json`
and the official browser runtime under `/runtime/` (unmodified; `oaw/PROVENANCE.md`). The **OAW Lab** (`/oaw`) runs a
peer network such as CONTINUITY **in the browser** through that runtime (AgentPass → consent card per hop →
fetch-and-run-locally); Express is not in the path. Default model: the runtime's `browser://mock`; a visitor key (BYOK)
stays in browser memory and goes only to the chosen provider.

OAW validation uses the reference runtime's validator, vendored unmodified in
`server/vendor/oaw/` (Apache-2.0; see `PROVENANCE.md`).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run dev:api` | Express API (watch mode) |
| `npm run typecheck` | TypeScript check (web + server) |
| `npm test` | Web + server tests (Vitest) |
| `npm run build` | Type check + production build to `dist/` |
| `npm run preview` | Serve the production build |

## Layout

```text
src/
  app/            App, routes, providers (Auth, Demo state)
  components/     layout/, common/, agent/, agentpass/
  features/       home, lifemission, agentmarket, agentpass, agentify, business, activity, auth
  demo/           DEMO-ONLY seed data + client-side policy/search/agentify heuristics
  services/       firebase/
  types/          Agent, Mission, ActivityEvent
```

## Demo mode — what is real and what isn't

Everything under `src/demo/` is in-browser demo logic. It is clearly labeled in the UI:

- All agents are seed data (`isDemo: true`, `verificationStatus: "unverified"`).
- AgentPass identity checks are shown as **not run**; mandate/budget checks run client-side
  for the demo only and must move to the backend (guide §4.1, §7.3).
- Money is sandbox only. Agentify does not fetch the website; capabilities come from the
  owner's description.
- Metrics are derived from demo-session state, or shown as “—” when not tracked.

## Deploy

Firebase project ID: `lifemissionos` (`.firebaserc`). `firebase.json` serves `dist/` as an SPA.

```bash
npm run build
firebase deploy --only hosting
```
