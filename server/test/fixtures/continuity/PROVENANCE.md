# CONTINUITY fixture

Snapshot (2026-11-28) of the public Open Agentic Web artifacts published by
<https://toskaman.github.io/continuity-agentic-web/>, used as the regression test for
existing-agentic-site discovery (`server/oaw/existing.test.ts`).

- `agent-manifest.json`, `continuity_coordinator.network.json`, `links.json`,
  `bridge/action-bridge.html` and `bridge/agent-manifest.json` are byte-for-byte copies.
- `site-actions.js` is a copy of the site's action module. Tests serve it as **text**; it is
  never imported or executed (its `./script.js` import is not included).
- The site's 56 KB `index.html` is not copied; tests use a small stand-in page.
