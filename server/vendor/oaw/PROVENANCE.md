# Vendored Open Agentic Web validator

Copied unmodified from https://github.com/cognizant-ai-labs/agentic-web
(commit 90d561d6185d3b5625f9d8055da4d259074af745, 2026-11-26),
path `skills/agentify-website/runtime/`:

- kernel.js, hocon.js, model.js
- generated/graph.gen.mjs, generated/validation.gen.mjs, generated/sly_data.gen.mjs
  (transpiled from neuro_san/kernel/*.py by nsxc)

Licensed under the Apache License 2.0 (see LICENSE). Used server-side by
`server/oaw/validate.ts` to validate generated network definitions with the same
code the reference browser runtime uses (`validateNetwork`, `parseHocon`).

Do not edit these files; re-copy them to update.
