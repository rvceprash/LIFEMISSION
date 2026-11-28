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

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit + component tests (Vitest) |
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
