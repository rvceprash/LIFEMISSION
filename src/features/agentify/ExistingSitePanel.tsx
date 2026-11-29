import type { AgentCapability, ExistingAgenticSite } from "../../../shared/agentify";
import { ExecutionLabel, ModeBadge } from "../../components/agent/CapabilityBadges";

const ext = (href: string, text = href) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {text}
  </a>
);
const yn = (v: unknown) => (v === true ? "yes" : v === false ? "no" : "—");

/**
 * What an already-agentified website publishes about itself. Everything here is read from the
 * site's own artifacts (untrusted text, rendered as plain text); LifeMission generated none of it.
 */
export function ExistingSitePanel({ site, capabilities }: { site: ExistingAgenticSite; capabilities: AgentCapability[] }) {
  const dep = site.deployment ?? {};
  return (
    <div className="existing">
      <div className="summary">
        <div className="row"><span>Brand</span><b>{site.brand}</b></div>
        {site.networks.map((n) => (
          <div key={n.name} className="list" style={{ margin: 0 }}>
            <div className="row"><span>Network</span><b><code>{n.name}</code></b></div>
            <div className="row"><span>Front man</span><b><code>{n.frontMan}</code></b></div>
            <div className="row"><span>Network URL</span><b className="small">{ext(n.peerUrl)}</b></div>
            <div className="row"><span>Definition</span><b className="small">{ext(n.definitionUrl)}</b></div>
            {n.model && <div className="row"><span>Model</span><b className="small">{n.model}</b></div>}
          </div>
        ))}
        <div className="row"><span>Manifest URL</span><b className="small">{ext(site.manifestUrl)}</b></div>
      </div>

      <h3 className="section">Actions / tools</h3>
      <div className="list">
        {capabilities.map((c) => (
          <div key={c.id} className="capline">
            <div className="row">
              <span>
                <b>{c.execution?.tool ?? c.name}</b> <code className="capid">{c.id}</code>
              </span>
              <span className="badges" style={{ margin: 0 }}>
                {c.execution?.effect && <span className="badge">effect: {c.execution.effect}</span>}
                <ModeBadge mode={c.mode} />
                {c.requiresApproval && <span className="badge gold">AgentPass approval</span>}
              </span>
            </div>
            {c.description && <div className="small muted">{c.description}</div>}
            <ExecutionLabel cap={c} />
          </div>
        ))}
      </div>
      {site.actions && (
        <p className="small muted">
          Action module {site.actions.moduleUrl ? ext(site.actions.moduleUrl, "site-actions") : "—"} {site.actions.moduleFetched ? "read as text (not executed)" : "not readable"} ·
          bridge {site.actions.bridgeUrl ? (site.actions.bridgeReachable ? "reachable" : "unreachable") : "none"} · shares{" "}
          {site.actions.bridgeSharedActions.length ? site.actions.bridgeSharedActions.join(", ") : "no actions"} with other sites.
        </p>
      )}

      <h3 className="section">Peers</h3>
      <div className="summary small">
        <div className="row"><span>Peer policy</span><b>{site.peerPolicy?.mode ?? "—"}</b></div>
        <div className="row"><span>Allowed peers</span><b>{site.allowedPeers.length ? site.allowedPeers.join(", ") : "none"}</b></div>
      </div>
      {site.peerPolicy?.note && <p className="small muted">{site.peerPolicy.note}</p>}
      <ul className="small">
        {site.networks.flatMap((n) => n.externalPeers).map((p) => (
          <li key={p.ref}>
            {p.label ?? p.ref} <span className="muted">· {p.origin ?? "relative"} · {p.allowedByPolicy ? "allowed by policy" : "not in allowed_peers"}</span>
          </li>
        ))}
      </ul>

      <h3 className="section">Runtime / deployment</h3>
      <div className="summary small">
        <div className="row"><span>Executable</span><b>{site.runtime.executable ? "✓ Yes" : "✕ No"}</b></div>
        <div className="row"><span>Self-contained runtime</span><b>{yn(dep.self_contained_runtime)}</b></div>
        <div className="row"><span>Deployment mode</span><b>{String(dep.mode ?? "—")}</b></div>
        <div className="row"><span>Direct BYOK</span><b>{yn(dep.direct_byok)}</b></div>
        <div className="row"><span>LLM router</span><b>{site.llmRouter?.baseUrl ?? "—"}</b></div>
        <div className="row"><span>Agent MCP</span><b>{site.agentMcp ? `${site.agentMcp.available ? "available" : "not available"}${site.agentMcp.reason ? ` — ${site.agentMcp.reason}` : ""}` : "—"}</b></div>
      </div>
      <ul className="small muted">
        {site.runtime.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {site.warnings.length > 0 && (
        <>
          <h3 className="section">Warnings</h3>
          <ul className="small muted">
            {site.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
