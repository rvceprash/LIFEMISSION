import type { MarketAgent } from "../../services/api/client";
import { pricingLabel } from "../../../shared/agentify";
import { AgentAvatar } from "./AgentBadges";
import { AvailabilityBadge, ExecutionLabel, ExecutionStateLabel, ModeBadge, OawReadinessRows, ProtocolBadges, ProvenanceLines, SourceBadge, SourceStatusBadge, VerificationStatusBadge } from "./CapabilityBadges";

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "AG";

export function RegistryAgentCard({ agent }: { agent: MarketAgent }) {
  const v = agent.verification;
  const card = agent.externalCard;
  const nanda = agent.registration?.nanda;
  return (
    <div className="card agentcard">
      <div className="agent">
        <AgentAvatar initials={initials(agent.providerName)} />
        <div>
          <h4>{agent.name}</h4>
          <p>
            <a href={agent.sourceWebsite} target="_blank" rel="noopener noreferrer">
              {agent.sourceWebsite.replace(/^https?:\/\//, "")}
            </a>
            {agent.ownedByYou && " · yours"}
          </p>
        </div>
      </div>
      <div className="badges">
        {/* Independent dimensions: ecosystem/protocols · source · verification · availability. */}
        <ProtocolBadges agent={agent} />
        <SourceBadge agent={agent} />
        {agent.integrationLevel === "companion" && <span className="badge">Companion · partial integration</span>}
        <VerificationStatusBadge status={agent.verificationStatus} />
        <AvailabilityBadge availability={agent.availability} />
        <SourceStatusBadge status={agent.sourceStatus} />
      </div>
      <ProvenanceLines agent={agent} />
      <div className="summary small">
        <div className="row"><span>Pricing</span><b>{pricingLabel(agent.pricing)}</b></div>
        {nanda && <div className="row"><span>Registry</span><b>Registered in NANDA</b></div>}
        {nanda && (
          <div className="row">
            <span>NANDA identifier</span>
            <b className="small"><code>{nanda.nandaIdentifier}</code></b>
          </div>
        )}
        <div className="row">
          <span>Identity</span>
          <b>
            {v.domainOwnershipVerified
              ? "✓ Verified"
              : nanda?.publisher
                ? `${nanda.publisher.displayName || nanda.publisher.identifier} · ${nanda.publisher.identityType}${nanda.domainVerified ? " · domain verified by NANDA" : ""}`
                : "◐ Partial (domain not verified)"}
          </b>
        </div>
        {!card && <div className="row"><span>Website</span><b>{v.websiteReachable ? "✓ Reachable" : "✕ Not verified"}</b></div>}
        {card ? (
          <div className="row">
            <span>{card.protocol === "a2a" ? "A2A agent card" : "MCP server card"}</span>
            <b>{card.valid ? <a href={card.cardUrl} target="_blank" rel="noopener noreferrer">✓ Valid</a> : "✕ Invalid"}</b>
          </div>
        ) : (
          <div className="row">
            <span>OAW network</span>
            <b>{v.networkValid ? <a href={agent.manifestUrl} target="_blank" rel="noopener noreferrer">✓ Valid</a> : "✕ Invalid"}</b>
          </div>
        )}
        {agent.type === "open-agentic-web" && (
          <div className="row">
            <span>Network URL</span>
            <b className="small"><a href={agent.networkUrl} target="_blank" rel="noopener noreferrer">{agent.networkUrl.replace(/^https?:\/\//, "")}</a></b>
          </div>
        )}
        {agent.executionState && (
          <div className="row">
            <span>Execution</span>
            <b><ExecutionStateLabel state={agent.executionState} /></b>
          </div>
        )}
        {agent.executionState && agent.executionState.state !== "EXECUTABLE_NOW" && agent.executionState.reasons[0] && (
          <div className="small muted">{agent.executionState.reasons[0]}</div>
        )}
        {agent.executionState || (agent.execution && !agent.execution.supported) ? (
          agent.oaw ? <OawReadinessRows readiness={agent.oaw.readiness} /> : null
        ) : agent.oaw ? (
          <OawReadinessRows readiness={agent.oaw.readiness} />
        ) : (
          <div className="row"><span>Execution</span><b>{agent.executionReadiness.executable}/{agent.executionReadiness.total} executable</b></div>
        )}
      </div>
      <div className="list" style={{ marginTop: 10 }}>
        {agent.capabilities.map((c) => (
          <div key={c.id} className="capline">
            <div className="row">
              <code className="capid">{c.id}</code>
              <span className="badges" style={{ margin: 0 }}>
                <ModeBadge mode={c.mode} />
                {c.requiresApproval && <span className="badge gold">AgentPass approval</span>}
              </span>
            </div>
            <ExecutionLabel cap={c} />
          </div>
        ))}
      </div>
    </div>
  );
}
