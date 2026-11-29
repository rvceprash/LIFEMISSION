import { useState } from "react";
import type { AgentifyDraft } from "../../../shared/agentify";

export function ArtifactsPanel({ draft }: { draft: AgentifyDraft }) {
  const a = draft.artifacts;
  const tabs = a
    ? ([
        ["agent-manifest.json", a.manifest, "OAW · public"],
        [`${a.networkName}.network.json`, a.network, "OAW · public"],
        ["links.json", a.links, "OAW · public"],
        ["LifeMission record", draft.definition, "Internal · not published as OAW"],
      ] as const)
    : [];
  const [tab, setTab] = useState(0);
  if (!a) return <p className="muted">No artifacts generated.</p>;
  const [, content, note] = tabs[tab];
  return (
    <div>
      <div className="tabs" role="tablist" aria-label="Generated artifacts">
        {tabs.map(([name], i) => (
          <button key={name} type="button" role="tab" aria-selected={i === tab} className={`btn ${i === tab ? "dark" : ""}`} onClick={() => setTab(i)}>
            {name}
          </button>
        ))}
      </div>
      <p className="small muted">{note}</p>
      <pre className="code artifact">{JSON.stringify(content, null, 2)}</pre>
    </div>
  );
}
