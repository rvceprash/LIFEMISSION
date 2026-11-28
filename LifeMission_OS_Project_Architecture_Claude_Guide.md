# LifeMission OS --- Product, Architecture & Claude Code Build Guide

**Status:** Hackathon MVP / commercial-platform foundation\
**Primary working directory:** `/Users/prashanth/Downloads/LifeMission`\
**Firebase project:** `LifeMissionOS` (project ID: `lifemissionos`)\
**Primary frontend:** React + Vite + TypeScript\
**Primary backend:** Node.js + Express + TypeScript\
**Primary data/auth/hosting:** Firebase Authentication + Cloud
Firestore + Firebase Hosting\
**Future database option:** PostgreSQL (explicitly deferred for the
hackathon)

------------------------------------------------------------------------

## 1. Project Overview

### 1.1 What LifeMission OS is

LifeMission OS is a platform for the emerging open agent economy. It is
not intended to be another chatbot or a single-purpose AI agent.

The platform connects four product capabilities:

1.  **LifeMission --- Accomplish**
    -   Consumer-facing mission orchestrator.
    -   A user states an outcome such as: "Move me from Louisville to
        Austin next month within a \$3,000 setup budget."
    -   LifeMission decomposes that goal into capabilities/tasks.
    -   It dynamically discovers specialist agents from AgentMarket.
    -   It coordinates those agents and presents one unified mission
        experience.
2.  **AgentMarket --- Discover**
    -   Marketplace and machine-discoverable registry of agents.
    -   Humans can browse/search agents.
    -   Other agents, including LifeMission, can query it by capability.
    -   Listings distinguish the source/type of each agent.
    -   The marketplace must contain genuine executable agents, not
        merely visual cards.
3.  **AgentPass --- Trust, Authorize and Govern**
    -   Control plane between a mission and consequential agent actions.
    -   Verifies agent identity/evidence.
    -   Evaluates capability, requested data, mandate, budget and
        policy.
    -   Obtains explicit human approval where required.
    -   Produces auditable authorization/interaction records.
    -   Payments are sandboxed for the hackathon; do not represent test
        transactions as real money.
4.  **Agentify --- Create**
    -   Supply-side onboarding for businesses.
    -   Analyzes a website/business and proposes agent capabilities.
    -   Generates Open Agentic Web-compatible artifacts/network
        definitions.
    -   Validates the generated agent.
    -   Creates/associates AgentPass identity evidence.
    -   Publishes the agent into AgentMarket.
    -   Once published, LifeMission should discover it dynamically;
        LifeMission must not require a hard-coded update.

### 1.2 Platform flywheel

``` mermaid
flowchart LR
    B[Business Website] --> AF[Agentify]
    AF --> V[Validate + AgentPass Identity]
    V --> AM[AgentMarket]
    AM --> LM[LifeMission]
    LM --> AP[AgentPass Authorization]
    AP --> EA[Executable Agents]
    EA --> O[Mission Outcome]
    O --> D[Demand / Usage]
    D --> AM
```

Commercial thesis:

> Businesses create supply through Agentify. AgentMarket provides
> discovery. AgentPass provides trust, delegated authority and
> governance. LifeMission turns the available agent supply into outcomes
> for people.

### 1.3 Hackathon proof

The hackathon version should prove the platform with a small number of
genuine integrations rather than a large fictional catalog.

Target inventory: - Open Agentic Web community/reference agents. -
Several independently hosted LifeMission-owned agents. - At least one
API-connected agent. - At least one business/site processed through
Agentify and published to AgentMarket.

Target mission: - Relocation / "Move me to Austin." - Capabilities may
include housing, moving, internet, travel and home essentials. -
TripPilot should use the existing Amadeus API credentials/integration to
return live flight offers. - At least one consequential action should
create externally verifiable state where practical (for example a real
calendar appointment), while financial transactions remain sandboxed.

Do not fabricate production customers, GMV, transaction counts or
marketplace liquidity. Demo metrics must be labeled and derived from
actual demo/test activity.

------------------------------------------------------------------------

## 2. Product Experience

### 2.1 Consumer journey

``` mermaid
flowchart TD
    U[User] --> LM[LifeMission]
    LM --> P[Mission Planner]
    P --> T1[Housing Task]
    P --> T2[Moving Task]
    P --> T3[Internet Task]
    P --> T4[Travel Task]
    T1 --> M[AgentMarket]
    T2 --> M
    T3 --> M
    T4 --> M
    M --> C[Candidate Agents]
    C --> PASS[AgentPass]
    PASS -->|Approved / permitted| EXEC[Independent Agent Execution]
    PASS -->|Human approval required| U
    EXEC --> R[Results]
    R --> LM
    LM --> OUT[Unified Mission Plan / Receipt]
```

### 2.2 Business journey

``` mermaid
flowchart TD
    BO[Business Owner] --> URL[Submit Website]
    URL --> AF[Agentify]
    AF --> ANALYZE[Analyze Business + Capabilities]
    ANALYZE --> REVIEW[Human Review / Edit]
    REVIEW --> GEN[Generate Agent Artifacts]
    GEN --> VALIDATE[Validate]
    VALIDATE --> ID[AgentPass Identity]
    ID --> TEST[Test Agent]
    TEST --> PUB[Publish to AgentMarket]
    PUB --> DISC[Discoverable by Humans + Agents]
    DISC --> LM[LifeMission Can Dynamically Use It]
```

### 2.3 Agent types

AgentMarket should display an explicit type/source badge.

Suggested initial taxonomy:

  -----------------------------------------------------------------------
  Type                                Meaning
  ----------------------------------- -----------------------------------
  `community`                         Public Open Agentic Web/community
                                      agent

  `lifemission-native`                Independently deployed agent owned
                                      by LifeMission

  `api-connected`                     Agent backed by a real external
                                      API, e.g. TripPilot → Amadeus

  `agentified`                        Business/site onboarded through
                                      Agentify

  `companion`                         Limited agent/assistant for a site
                                      that is not natively integrated; no
                                      unsupported claims about
                                      checkout/account access
  -----------------------------------------------------------------------

Capability maturity must also be explicit. Example: a retail companion
may support product discovery but not checkout.

------------------------------------------------------------------------

## 3. Technology Stack

### 3.1 Frontend

-   React
-   Vite
-   TypeScript
-   React Router
-   CSS/Tailwind may be used, but preserve the approved HTML prototype's
    visual language during initial conversion.
-   Firebase Web SDK
-   Fetch/Axios only where needed; prefer a small API abstraction.
-   Mermaid is documentation-only unless a runtime visualization is
    intentionally added.

### 3.2 Backend

-   Node.js
-   Express
-   TypeScript
-   Firebase Admin SDK
-   REST endpoints for server-only operations.
-   Agent integrations/adapters.
-   Agent registry service.
-   AgentPass verification/policy service.
-   Agentify server-side analysis/generation endpoints.
-   Amadeus adapter.
-   Do not expose server secrets to the browser.

Deployment target for Express: - Prefer a Firebase-compatible serverless
deployment path (for example Cloud Functions for Firebase) for the
hackathon if it keeps deployment simple. - If the Express service is
deployed separately, keep the frontend API URL environment-driven and
document the deployment clearly.

### 3.3 Firebase

Firebase project: **LifeMissionOS** — project ID **`lifemissionos`** (Firebase CLI commands take the lowercase ID)

Use: - Firebase Hosting - Firebase Authentication - Cloud Firestore -
Firebase SDK in the frontend - Firebase Admin SDK only in trusted
backend code - Firebase CLI

Already planned commands:

``` bash
npm install firebase
npm install -g firebase-tools
```

The user has created:

``` text
/Users/prashanth/Downloads/LifeMission/.env.local
```

with Firebase configuration/API keys.

**Never commit `.env.local`.**

### 3.4 AI / Agent integrations

Initial model/inference approach: - Gemini/Firebase AI integration where
appropriate. - Maintain an inference abstraction so the product is not
hard-coupled to one model. - Amadeus for live flight search via
TripPilot. - Official Open Agentic Web runtime/specification for
interoperable agent execution. - Public/community Open Agentic Web
agents where usable. - LifeMission-owned agents must be independently
deployable/discoverable rather than merely local JavaScript objects.

### 3.5 Deferred technology

Do **not** add PostgreSQL during the hackathon unless Firestore creates
a concrete blocker.

PostgreSQL may later be useful for: - relational marketplace
analytics, - complex transactional reporting, - billing/settlement, -
high-volume audit queries, - relational enterprise data.

For the hackathon: - Firestore is the system of record. - Avoid
Kubernetes/GKE. - Avoid unnecessary microservices. - Avoid real payment
custody/settlement. - Avoid mobile apps. - Avoid infrastructure that
does not improve the demo or conformity.

------------------------------------------------------------------------

## 4. Technical Architecture

``` mermaid
flowchart TB
    subgraph Browser["Browser / React App"]
        UI[React UI]
        AUTH[Firebase Auth Client]
        LMUI[LifeMission UI]
        MKUI[AgentMarket UI]
        APUI[AgentPass UI]
        AFUI[Agentify UI]
    end

    subgraph Firebase["Firebase / Google Cloud"]
        HOST[Firebase Hosting]
        FAUTH[Firebase Authentication]
        FS[(Cloud Firestore)]
        API[Express API / Serverless Backend]
    end

    subgraph Core["LifeMission Services"]
        MS[Mission Service]
        REG[Agent Registry / Market Service]
        PASS[AgentPass Policy + Verification]
        AGF[Agentify Service]
        AUD[Audit Service]
        INF[Inference Adapter]
    end

    subgraph External["External / Independent Systems"]
        OAW[Open Agentic Web Agents]
        OWN[LifeMission-Owned Independent Agents]
        AMADEUS[Amadeus API]
        EXT[Other Approved APIs / Actions]
    end

    HOST --> UI
    UI --> AUTH
    AUTH --> FAUTH
    UI -->|ID token| API
    API --> FS
    API --> MS
    API --> REG
    API --> PASS
    API --> AGF
    API --> AUD
    API --> INF
    REG --> OAW
    REG --> OWN
    MS --> PASS
    PASS --> OAW
    PASS --> OWN
    OWN --> AMADEUS
    OWN --> EXT
```

### 4.1 Architectural rule

**UI components must not contain business-critical agent/security
logic.**

React displays state and collects user input. Trusted verification,
sensitive API calls, registry mutations, policy evaluation and
secret-bearing integrations belong on the backend.

### 4.2 Agent execution rule

Do not simulate an independent agent by fetching its manifest and then
asking LifeMission's own LLM to "pretend to be" that agent.

Preferred execution:

``` text
LifeMission
  → AgentMarket discovery
  → selected public network/agent endpoint
  → AgentPass checks
  → user authorization if required
  → actual peer/network execution
  → result returned to LifeMission
```

------------------------------------------------------------------------

## 5. Data Flow Diagrams

### 5.1 Level 0 DFD

``` mermaid
flowchart LR
    USER[Consumer] -->|Mission / approvals| SYS((LifeMission OS))
    BUSINESS[Business Owner] -->|Website / capabilities| SYS
    SYS -->|Results / mission receipt| USER
    SYS -->|Agent status / usage| BUSINESS
    SYS <-->|Discovery / execution| AGENTS[External Agents]
    SYS <-->|Live data/actions| APIS[External APIs]
    SYS <-->|Identity / application data| FB[Firebase]
```

### 5.2 Mission execution DFD

``` mermaid
sequenceDiagram
    actor User
    participant UI as React App
    participant API as Express API
    participant Mission as Mission Service
    participant Market as AgentMarket
    participant Pass as AgentPass
    participant Peer as Independent Agent
    participant DB as Firestore

    User->>UI: Submit mission
    UI->>API: POST /missions + Firebase ID token
    API->>Mission: Create/decompose mission
    Mission->>Market: Discover agents by capability
    Market-->>Mission: Ranked compatible agents
    Mission->>Pass: Evaluate selected agent + requested authority
    Pass-->>Mission: allowed / approval_required / denied
    alt approval required
        Mission-->>UI: Request explicit approval
        User->>UI: Approve once
        UI->>API: POST authorization
        API->>Pass: Create scoped authorization
    end
    Mission->>Peer: Execute allowed capability
    Peer-->>Mission: Result
    Mission->>DB: Persist task/result/audit
    Mission-->>UI: Mission progress/result
```

### 5.3 Agentify publishing DFD

``` mermaid
sequenceDiagram
    actor Owner as Business Owner
    participant UI as Agentify UI
    participant API as Express API
    participant Agentify as Agentify Service
    participant Pass as AgentPass
    participant Market as AgentMarket Registry
    participant DB as Firestore

    Owner->>UI: Submit website + intended actions
    UI->>API: Analyze request
    API->>Agentify: Analyze website/business
    Agentify-->>UI: Proposed capabilities
    Owner->>UI: Review/edit/approve
    UI->>API: Generate artifacts
    API->>Agentify: Generate network/manifest
    Agentify->>Agentify: Validate artifacts
    Agentify->>Pass: Create/associate identity evidence
    Pass-->>Agentify: Verification status
    Owner->>UI: Publish
    UI->>API: Publish agent
    API->>Market: Register listing
    Market->>DB: Persist searchable agent record
```

------------------------------------------------------------------------

## 6. Suggested Firestore Model

Start simple. Optimize only after real usage.

``` text
users/{uid}
businesses/{businessId}
agents/{agentId}
agents/{agentId}/versions/{versionId}
missions/{missionId}
missions/{missionId}/tasks/{taskId}
authorizations/{authorizationId}
interactions/{interactionId}
auditEvents/{eventId}
agentifyJobs/{jobId}
```

### 6.1 `users`

``` ts
{
  uid: string;
  displayName?: string;
  email?: string;
  role: "consumer" | "business" | "admin";
  createdAt: Timestamp;
}
```

### 6.2 `agents`

``` ts
{
  id: string;
  name: string;
  description: string;
  type: "community" | "lifemission-native" | "api-connected" | "agentified" | "companion";
  providerName: string;
  manifestUrl?: string;
  networkUrl?: string;
  capabilities: string[];
  capabilityMaturity: Record<string, "read" | "action" | "transaction">;
  status: "draft" | "validating" | "live" | "unreachable" | "disabled";
  verificationStatus: "unverified" | "verified" | "failed";
  trustEvidence?: Record<string, unknown>;
  pricing?: {
    model: "free" | "per-task" | "subscription" | "demo";
    amount?: number;
    currency?: string;
  };
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

Do not make a single opaque numeric "trust score" the sole security
decision. Store evidence and policy outcomes.

### 6.3 `missions`

``` ts
{
  id: string;
  ownerUid: string;
  title: string;
  rawGoal: string;
  status: "planning" | "running" | "waiting_approval" | "completed" | "failed";
  budget?: {
    amount: number;
    currency: string;
  };
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

### 6.4 `authorizations`

``` ts
{
  id: string;
  missionId: string;
  userUid: string;
  agentId: string;
  capability: string;
  scope: "once" | "mission" | "session";
  dataScopes: string[];
  maxAmount?: number;
  currency?: string;
  status: "pending" | "approved" | "denied" | "expired" | "revoked";
  createdAt: Timestamp;
  expiresAt?: Timestamp;
}
```

------------------------------------------------------------------------

## 7. Security Architecture

Security is a first-class product feature because agents can request
data and actions.

### 7.1 Authentication

Use Firebase Authentication.

Frontend: 1. User signs in. 2. Firebase returns an ID token. 3. React
sends the ID token as a bearer token to protected Express endpoints.

Backend: 1. Verify the ID token with Firebase Admin. 2. Derive `uid`
from the verified token. 3. Never trust a `uid`, role or business
ownership value supplied only by the browser.

### 7.2 Authorization

Use server-side authorization for: - business ownership, - publishing
agents, - mission access, - authorization grants, - administrative
actions, - sensitive marketplace mutations.

Firestore Security Rules are defense-in-depth, not a substitute for
backend authorization.

### 7.3 AgentPass policy checks

Before consequential execution evaluate:

1.  Is the agent reachable?
2.  Is its declared identity/manifest/network valid?
3.  Does it expose the requested capability?
4.  Is the capability allowed for this mission?
5.  What data scopes does it request?
6.  Is sensitive data involved?
7.  Is a transaction requested?
8.  Is the amount within the mission/category mandate?
9.  Does the user have a valid scoped authorization?
10. Is the authorization expired/revoked?
11. Does the action require explicit human confirmation?

Fail closed.

### 7.4 Human-in-the-loop policy

Examples:

**May proceed without additional confirmation** - public/read-only
search, - public flight search, - capability discovery, - non-sensitive
comparison.

**Normally requires explicit confirmation** - sharing home address, -
sharing phone/email where not already authorized, - booking an
appointment, - placing an order, - committing money, -
changing/canceling an external reservation, - granting persistent
access.

### 7.5 Secrets

Rules: - `.env.local` must be in `.gitignore`. - Firebase client
configuration is not treated like a server secret, but security must
rely on Auth, Security Rules, App Check where applicable and backend
authorization---not hiding the client config. - Amadeus client secrets,
private signing keys, payment secrets and service credentials must never
be bundled into React. - Server-only secrets must use backend
environment/secrets configuration. - Never print secrets in logs. -
Never paste credentials into README, issues, commits or Claude prompts.

### 7.6 External-site credentials

Do not collect/store Walmart, Kroger or other consumer-site passwords to
automate their websites.

A user account on a third-party site does not automatically authorize
LifeMission to automate it.

Use: - official APIs, - approved OAuth flows, - Open Agentic Web
actions, - merchant-provided integrations, - user-confirmed handoff to
the merchant site.

### 7.7 Auditability

Create append-oriented audit events for: - agent discovery, -
verification, - policy decision, - authorization request, -
approval/denial, - peer invocation, - external action, - failure, -
revocation.

Do not store raw secrets or unnecessary sensitive payloads in audit
logs.

------------------------------------------------------------------------

## 8. React Application Structure

Recommended initial structure:

``` text
LifeMission/
├── src/
│   ├── app/
│   │   ├── App.tsx
│   │   ├── router.tsx
│   │   └── providers/
│   ├── components/
│   │   ├── layout/
│   │   ├── common/
│   │   └── agent/
│   ├── features/
│   │   ├── lifemission/
│   │   ├── agentmarket/
│   │   ├── agentpass/
│   │   ├── agentify/
│   │   ├── business/
│   │   └── activity/
│   ├── services/
│   │   ├── api/
│   │   ├── firebase/
│   │   └── auth/
│   ├── types/
│   ├── hooks/
│   └── styles/
├── functions/                  # if Express is deployed via Firebase Functions
│   └── src/
│       ├── index.ts
│       ├── app.ts
│       ├── middleware/
│       ├── routes/
│       ├── services/
│       │   ├── missions/
│       │   ├── registry/
│       │   ├── agentpass/
│       │   ├── agentify/
│       │   ├── agents/
│       │   ├── amadeus/
│       │   └── audit/
│       └── types/
├── public/
│   └── agentic/
├── docs/
├── tests/
├── .env.local
├── .env.example
├── .gitignore
├── firebase.json
├── firestore.rules
├── firestore.indexes.json
├── package.json
└── README.md
```

If the existing codebase already has a sensible structure, refactor
incrementally rather than deleting working code merely to match this
tree.

------------------------------------------------------------------------

## 9. Converting the Approved HTML Prototype to React

The clickable design prototype is the visual/interaction baseline.

Expected location: `/Users/prashanth/Downloads/LifeMission`

Claude must first inspect the directory and locate the prototype HTML.
Do not overwrite/delete it until the React version has been verified.

### 9.1 Conversion principles

1.  Preserve the overall information architecture and visual hierarchy.
2.  Convert each major screen into a route/page.
3.  Extract reusable UI rather than copying markup.
4.  Replace direct DOM manipulation with React state.
5.  Replace inline `onclick` handlers with React event handlers.
6.  Replace hard-coded arrays with typed seed/service data.
7.  Keep demo state separate from real Firestore-backed state.
8.  Preserve responsive behavior.
9.  Maintain accessible buttons, labels and navigation.
10. Do not silently invent backend functionality. Clearly label
    demo/sandbox states until real integrations exist.

### 9.2 Initial routes

``` text
/                    Platform Home
/mission             LifeMission
/market              AgentMarket
/pass                AgentPass / authorization center
/agentify            Agentify
/business            Business Console
/activity            Agent Activity
/login               Authentication
```

Later:

``` text
/missions/:missionId
/agents/:agentId
/business/agents/:agentId
/authorizations/:authorizationId
```

### 9.3 Suggested React components

``` text
AppShell
SidebarNavigation
TopBar
MetricCard
AgentCard
AgentTypeBadge
CapabilityBadge
MissionProgress
MissionTaskList
AgentTeam
AgentActivityTimeline
AgentPassPanel
AuthorizationModal
MandateSummary
AgentSearch
AgentifyWizard
CapabilityEditor
GeneratedArtifactPreview
BusinessAgentList
MarketplaceFunnel
EmptyState
LoadingState
ErrorState
```

------------------------------------------------------------------------

## 10. Instructions for Claude Code

Use this section as Claude's operating brief.

### 10.1 Claude's role

Claude is the implementation partner. It should: - inspect before
editing, - understand existing architecture, - make small coherent
changes, - run tests/build after meaningful changes, - explain important
architectural deviations, - preserve working functionality, - avoid
unnecessary dependencies, - never expose credentials, - maintain this
document as architecture evolves.

### 10.2 First action

From Terminal:

``` bash
cd /Users/prashanth/Downloads/LifeMission
claude
```

Then give Claude:

``` text
Read the project documentation and inspect the entire current codebase before making changes.

The clickable HTML prototype in this directory is the approved UX/design baseline. Convert it into a maintainable React + Vite + TypeScript application.

Use the architecture and requirements in the LifeMission OS project architecture document as the source of truth.

Do not delete or overwrite the original HTML prototype.

First:
1. inventory the existing files;
2. identify whether a React/Vite project already exists;
3. propose the minimum migration/refactor plan;
4. identify anything that conflicts with the target architecture;
5. then implement the initial React application.

Create routes for:
- Platform Home
- LifeMission
- AgentMarket
- AgentPass
- Agentify
- Business Console
- Agent Activity
- Login

Extract reusable components. Replace direct DOM manipulation with React state and routing. Preserve the prototype's design and interactions closely.

Set up Firebase using environment variables from .env.local. Never print, expose or commit secret values.

Use Firebase Authentication and Firestore abstractions, but preserve a clearly labeled demo/seed mode so the UI remains usable before all backend integrations are complete.

Do not add PostgreSQL, Kubernetes, real payment processing, or unrelated features.

After implementation:
- run type checking;
- run tests;
- run npm build;
- fix all errors;
- summarize the files changed and remaining gaps.
```

### 10.3 Claude coding rules

Claude should follow these rules throughout the project:

``` text
1. Never commit .env.local or credentials.
2. Never put server secrets in VITE_* variables.
3. Do not fake external-agent execution in production paths.
4. Demo/seed data must be explicitly identifiable as demo data.
5. Do not fabricate production metrics.
6. Keep external integrations behind adapters/interfaces.
7. Keep agent types and capabilities typed.
8. Consequential actions go through AgentPass.
9. Fail closed on verification/authorization errors.
10. Maintain audit events for consequential operations.
11. Do not add dependencies when native/browser/installed functionality is sufficient.
12. Keep Firestore access behind repository/service modules where practical.
13. Do not make broad refactors and feature changes in the same commit.
14. Build/test before declaring a task complete.
15. Update documentation when architecture or setup changes.
```

------------------------------------------------------------------------

## 11. Initial Development Sequence

### Phase 1 --- React conversion

1.  Inspect prototype.
2.  Initialize/normalize React + Vite + TypeScript.
3.  Add routing.
4.  Convert shell/navigation.
5.  Convert all prototype screens.
6.  Extract reusable components.
7.  Preserve demo interactions.
8.  Build successfully.

### Phase 2 --- Firebase foundation

Install:

``` bash
npm install firebase
npm install -g firebase-tools
```

Login/select project:

``` bash
firebase login
firebase projects:list
firebase use lifemissionos
```

If the project alias has not been initialized locally:

``` bash
firebase init
```

Select only the products currently needed. For the MVP this will
normally include: - Hosting - Firestore - Functions if Express is hosted
through Firebase Functions

When prompted for the Hosting public directory for a Vite app, use:

``` text
dist
```

Configure as a single-page application so React routes fall back to
`index.html`.

### Phase 3 --- Authentication

Implement: - Auth provider/context. - Sign in/sign out. - Protected
business/mission routes where appropriate. - Backend Firebase ID-token
verification.

### Phase 4 --- Firestore

Implement repositories/services for: - agents, - missions, -
authorizations, - audit events, - businesses.

Seed only the minimum demo records required.

### Phase 5 --- Express API

Create protected API endpoints such as:

``` text
GET    /api/health
GET    /api/agents
GET    /api/agents/:id
POST   /api/agents
POST   /api/agents/:id/publish

POST   /api/missions
GET    /api/missions/:id
POST   /api/missions/:id/plan
POST   /api/missions/:id/execute

POST   /api/authorizations
POST   /api/authorizations/:id/approve
POST   /api/authorizations/:id/deny

POST   /api/agentify/analyze
POST   /api/agentify/generate
POST   /api/agentify/validate
POST   /api/agentify/publish

GET    /api/audit?missionId=...
```

Endpoint names can evolve, but keep REST responsibilities clear.

### Phase 6 --- Real agents

Implement in this order: 1. AgentMarket registry. 2. Open Agentic Web
community/reference agents. 3. TripPilot with live Amadeus search. 4.
LifeMission-owned independently hosted agents. 5. Agentify-created agent
publishing. 6. AgentPass authorization. 7. LifeMission dynamic
orchestration.

------------------------------------------------------------------------

## 12. Git and Repository Setup

Do this after the initial React build is stable and secrets are
excluded.

### 12.1 Verify `.gitignore`

At minimum:

``` gitignore
node_modules/
dist/
.env
.env.*
!.env.example
.firebase/
*.log
.DS_Store
```

If Firebase or local tooling requires a safe non-secret config file, add
only that file intentionally.

### 12.2 Initialize Git

``` bash
cd /Users/prashanth/Downloads/LifeMission

git init
git status
git add .
git status
```

**Before committing, inspect `git status` and confirm `.env.local` is
NOT staged.**

Then:

``` bash
git commit -m "feat: initialize LifeMission OS platform"
```

Create a GitHub repository, then use the exact remote URL GitHub gives
you:

``` bash
git branch -M main
git remote add origin https://github.com/rvceprash/LIFEMISSION.git
git push -u origin main
```

The repository above is the one created on GitHub for this project. Run
`git remote add origin` only once; if `origin` already exists, use
`git remote set-url origin <url>` instead. Do not place a guessed
repository URL in scripts or documentation.

### 12.3 Suggested branch workflow

For a solo hackathon build, keep it simple:

``` text
main       deployable/stable
feature/*  larger isolated work
fix/*      bug fixes
```

Small changes may go directly to `main` if build/test gates are
respected.

------------------------------------------------------------------------

## 13. Firebase Hosting and Deployment

### 13.1 Local production build

``` bash
npm run build
```

Verify:

``` bash
npm run preview
```

### 13.2 Firebase Hosting

Typical deployment:

``` bash
firebase deploy --only hosting
```

If backend Functions/Firestore rules are ready:

``` bash
firebase deploy
```

Do not deploy until: - build passes, - secrets are not bundled, -
Firebase project is confirmed as `lifemissionos`, - Firestore rules are
reviewed, - production environment variables/secrets are configured.

### 13.3 SPA Hosting configuration

The Firebase Hosting configuration should ultimately behave like:

``` json
{
  "hosting": {
    "public": "dist",
    "ignore": [
      "firebase.json",
      "**/.*",
      "**/node_modules/**"
    ],
    "rewrites": [
      {
        "source": "**",
        "destination": "/index.html"
      }
    ]
  }
}
```

If backend Functions share the same domain, API rewrites may be added
before the SPA fallback.

------------------------------------------------------------------------

## 14. DevOps / Continuous Deployment

After the first manual deployment works, establish CI/CD.

Desired flow:

``` mermaid
flowchart LR
    DEV[Local Development] --> GIT[Git Commit]
    GIT --> GH[GitHub]
    GH --> CI[Build + Test]
    CI -->|main passes| DEPLOY[Firebase Deploy]
    DEPLOY --> HOST[Firebase Hosting]
```

Minimum CI gates: 1. Install dependencies with lockfile. 2. Type check.
3. Unit tests. 4. Production build. 5. Deploy only after successful
checks.

For hackathon speed, Firebase's GitHub integration may be used for
Hosting previews/production deployment, or a GitHub Actions workflow can
be configured. Do not put Firebase service-account JSON or other
long-lived credentials directly into the repository.

Recommended deployment behavior: - Pull request/feature branch →
build/test + optional preview channel. - `main` → production Firebase
Hosting deployment after successful checks.

Do not establish automated production deployment until the first manual
deployment has been verified.

------------------------------------------------------------------------

## 15. Environments

Keep three conceptual modes:

### Local development

``` text
localhost
Firebase project/dev resources as configured
demo agents allowed
verbose developer diagnostics
```

### Demo/staging

``` text
public URL
real community agents
real Amadeus sandbox/test API where applicable
sandbox transactions
demo/test users
```

### Production/future

``` text
real customers
production integrations
billing
stronger operational controls
```

Do not blur demo/staging with production.

------------------------------------------------------------------------

## 16. Observability

For the MVP record: - request correlation ID, - mission ID, - agent
ID, - capability, - verification result, - policy decision, -
authorization ID, - execution start/end, - latency, - success/failure, -
external integration used.

Do not log: - passwords, - access tokens, - API secrets, - full payment
data, - unnecessary sensitive user data.

The Agent Activity UI should be backed by these events rather than
fabricated timeline strings once the backend is connected.

------------------------------------------------------------------------

## 17. Testing Strategy

### Unit tests

-   capability matching,
-   manifest/network validation,
-   AgentPass policy decisions,
-   budget/mandate enforcement,
-   authorization expiry/revocation,
-   adapter parsing,
-   mission decomposition result validation.

### Integration tests

-   authenticated Express endpoint,
-   Firestore repositories,
-   AgentMarket discovery,
-   AgentPass approval flow,
-   TripPilot/Amadeus adapter using safe test/sandbox behavior,
-   Agentify publish → AgentMarket discovery.

### End-to-end test

The critical test:

``` text
Create mission
→ decompose
→ query AgentMarket
→ discover agent
→ verify
→ request authorization
→ approve
→ execute independent agent
→ persist result
→ show mission result + audit trace
```

Before submission, this path must run repeatedly without manual code
intervention.

------------------------------------------------------------------------

## 18. Definition of Done for the First Build

The initial React conversion is done when:

-   [ ] Original HTML prototype is preserved.
-   [ ] React + Vite + TypeScript runs locally.
-   [ ] All seven prototype destinations are routes/screens.
-   [ ] Navigation works.
-   [ ] Mission demo interaction works.
-   [ ] AgentMarket cards/search interaction works.
-   [ ] AgentPass authorization modal/panel works.
-   [ ] Agentify wizard interaction works.
-   [ ] Business Console renders.
-   [ ] Agent Activity renders.
-   [ ] Firebase initialization is environment-based.
-   [ ] `.env.local` is ignored.
-   [ ] `npm run build` succeeds.
-   [ ] No TypeScript errors.
-   [ ] Git repository is initialized only after secrets are checked.
-   [ ] First Firebase Hosting deployment succeeds.

------------------------------------------------------------------------

## 19. Definition of Done for the Hackathon MVP

-   [ ] Public HTTPS LifeMission OS application.
-   [ ] Firebase Authentication works.
-   [ ] Firestore-backed registry/missions/audit data.
-   [ ] AgentMarket contains genuine reachable agents.
-   [ ] Agent type/source clearly displayed.
-   [ ] Open Agentic Web community/reference agents integrated where
    technically compatible.
-   [ ] At least two LifeMission-owned agents independently deployed.
-   [ ] TripPilot returns live Amadeus flight offers.
-   [ ] Agentify can create/validate/publish at least one working agent.
-   [ ] Newly published Agentify agent becomes dynamically discoverable
    by LifeMission.
-   [ ] AgentPass gates consequential actions.
-   [ ] One externally verifiable action is demonstrated.
-   [ ] Payments remain clearly sandbox/test.
-   [ ] No fabricated customer/transaction claims.
-   [ ] Open Agentic Web conformity requirements are validated.
-   [ ] Critical mission E2E flow is stable.
-   [ ] README/setup documentation is complete.
-   [ ] GitHub repository is clean of credentials.
-   [ ] Demo video tells one clear end-to-end story.

------------------------------------------------------------------------

## 20. Product Guardrails

Keep these decisions unless there is a documented reason to change them:

-   Firebase over PostgreSQL for the hackathon.
-   React/Vite/TypeScript frontend.
-   Express/TypeScript backend.
-   One platform, four product modules.
-   Real interoperability over fake marketplace scale.
-   Agent source/type transparency.
-   Official/approved integrations over credential-based browser
    automation.
-   Sandbox payments.
-   Human confirmation for consequential actions.
-   One deeply polished relocation mission for the demo.
-   Agentify publishing must feed AgentMarket.
-   LifeMission must discover published agents dynamically.
-   Open Agentic Web conformity is a release gate, not a last-minute
    task.

------------------------------------------------------------------------

## 21. Immediate Next Command Sequence

From a terminal:

``` bash
cd /Users/prashanth/Downloads/LifeMission

# Inspect files first
pwd
ls -la

# Confirm the environment file exists but DO NOT print its values
test -f .env.local && echo ".env.local exists"

# Start Claude Code
claude
```

Give Claude the implementation brief in Section 10.

Once Claude has produced the first working React build:

``` bash
npm install
npm install firebase
npm run build
npm run dev
```

Then verify `.gitignore` and secrets before initializing/pushing Git.

After the application works locally:

``` bash
firebase login
firebase use lifemissionos
firebase init
npm run build
firebase deploy --only hosting
```

Establish GitHub/CI/CD only after the first manual build and Firebase
deployment are confirmed. Git setup (including the GitHub remote) is
in §12.2 — do it only after `.gitignore` exists and `git status` shows
`.env.local` is not staged.

------------------------------------------------------------------------

## 22. Guiding Principle

Every important demo claim should be provable.

If the UI says an agent is live, its endpoint/network should be
reachable.\
If it says a passport is verified, verification logic should actually
run.\
If it says a flight is live, it should come from the configured external
API.\
If it says an action was authorized, there should be an authorization
record.\
If Agentify says an agent was published, AgentMarket should discover
it.\
If LifeMission says an independent agent executed a task, that
independent agent---not LifeMission pretending to be it---should have
executed it.

**Build a small real network, not a large fictional one.**
