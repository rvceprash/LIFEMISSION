# Open Agentic Web runtime and build: provenance

`public/runtime/` is an unmodified copy of `skills/agentify-website/runtime/` from
https://github.com/cognizant-ai-labs/agentic-web at commit
`90d561d6185d3b5625f9d8055da4d259074af745` (2026-11-26), Apache-2.0 (`public/runtime/LICENSE.txt`).
It is the nsdeploy browser runtime (`53a787c`) with agentic-web's documented edits
(see `public/runtime/README.md`). Do not edit it; re-copy to update.

`oaw/lifemission.hocon` is the source of LifeMission's network. The published
`public/lifemission.network.json`, `public/agent-mcp.json` and `public/.well-known/*` are
written by that repository's unmodified `skills/agentify-website/scripts/build_network.mjs`:

    node <agentic-web>/skills/agentify-website/scripts/build_network.mjs oaw/lifemission.hocon \
      --manifest public/agent-manifest.json --runtime public/runtime --out public/lifemission.network.json

Add `--check` to verify (expected: OK with two warnings, no `cruse` block, and `partner_rules`
without a `website_<read_action>`, since LifeMission has no site actions).
