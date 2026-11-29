# CONTINUITY peer fixtures

Byte-for-byte snapshots (2026-11-29) of the public Open Agentic Web artifacts that the four
CONTINUITY partner sites publish at `https://gpaschercher-sudo.github.io/<site>/`:

- `moveco-agentic-peer` (network `moveco_dispatch`, MoveCo Express)
- `permitflow-agentic-peer` (network `permitflow_advisor`, PermitFlow Civic Prep)
- `homeconnect-agentic-peer` (network `homeconnect_scheduler`, HomeConnect Fiber)
- `powerflow-agentic-peer` (network `powerflow_grid`, PowerFlow Energy)

Each folder has `agent-manifest.json`, `<network>.network.json`, `links.json` and
`bridge/agent-manifest.json`. Used only by `src/oaw/lifemissionOaw.test.ts` (TESTED WITH MOCK:
served through a stub `fetch`). The live check runs against the publishers' own URLs.
Do not edit; re-download to update.
