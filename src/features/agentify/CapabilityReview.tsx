import { useState } from "react";
import type { AgentCapability } from "../../../shared/agentify";
import { ExecutionLabel, ModeBadge } from "../../components/agent/CapabilityBadges";

interface Props {
  capabilities: AgentCapability[];
  disabled: boolean;
  onToggle(id: string, accepted: boolean): void;
  onDescription(id: string, description: string): void;
}

export function CapabilityReview({ capabilities, disabled, onToggle, onDescription }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="list">
      {capabilities.map((c) => (
        <div key={c.id} className={`lineitem capitem ${c.accepted ? "" : "denied"}`}>
          <div className="row" style={{ alignItems: "flex-start" }}>
            <label className="capcheck">
              <input type="checkbox" checked={c.accepted} disabled={disabled} onChange={(e) => onToggle(c.id, e.target.checked)} />
              <span>
                <b>{c.name}</b>
                <code className="capid">{c.id}</code>
              </span>
            </label>
            <div className="badges" style={{ margin: 0, justifyContent: "flex-end" }}>
              <ModeBadge mode={c.mode} />
              {c.requiresApproval && <span className="badge gold">Approval required</span>}
            </div>
          </div>
          <div className="row small" style={{ marginTop: 6 }}>
            <span className="muted">
              Confidence {Math.round(c.confidence * 100)}%
              {c.evidence.every((e) => e.type === "description") && " · from your description only"}
            </span>
            <ExecutionLabel cap={c} />
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            <button
              type="button"
              className="btn linkbtn"
              aria-expanded={open === c.id}
              onClick={() => setOpen(open === c.id ? null : c.id)}
            >
              {open === c.id ? "Hide details" : `Evidence (${c.evidence.length}) & description`}
            </button>
          </div>
          {open === c.id && (
            <div className="capdetail">
              <ul className="small evidence">
                {c.evidence.map((e, i) => (
                  <li key={i}>
                    <span className="badge">{e.type}</span> “{e.text}”{e.source ? <span className="muted"> · {e.source}</span> : null}
                  </li>
                ))}
              </ul>
              <div className="form">
                <label htmlFor={`desc-${c.id}`}>Description</label>
                <textarea
                  id={`desc-${c.id}`}
                  rows={2}
                  maxLength={300}
                  defaultValue={c.description}
                  disabled={disabled}
                  onBlur={(e) => e.target.value.trim() !== c.description && onDescription(c.id, e.target.value)}
                />
              </div>
              <p className="small muted">
                Mode, approval and execution status come from Agentify's classification and integration evidence and cannot be edited.
              </p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
