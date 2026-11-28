import type { Agent } from "../../types/agent";
import { AgentAvatar, AgentTypeBadge, VerificationBadge, maxMaturity } from "./AgentBadges";

export function AgentCard({ agent, onHire }: { agent: Agent; onHire(agent: Agent): void }) {
  const price = agent.pricing?.amount;
  return (
    <div className="card agentcard">
      <div className="agent">
        <AgentAvatar initials={agent.initials} />
        <div>
          <h4>{agent.name}</h4>
          <p>
            {agent.category} · up to <b>{maxMaturity(agent)}</b>
          </p>
        </div>
      </div>
      <div className="badges">
        <AgentTypeBadge type={agent.type} />
        <VerificationBadge agent={agent} />
      </div>
      <p className="small muted">{agent.description}</p>
      <div className="row">
        <span className="price">
          {price !== undefined ? `$${price.toFixed(2)}` : "Free"}
          {agent.pricing?.model === "demo" && <span className="small muted"> demo</span>}
        </span>
        <button type="button" className="btn primary" onClick={() => onHire(agent)}>
          Inspect &amp; hire
        </button>
      </div>
    </div>
  );
}
