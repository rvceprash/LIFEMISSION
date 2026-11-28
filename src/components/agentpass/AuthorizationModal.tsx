import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { evaluateRequest } from "../../demo/policy";
import { PolicyChecks } from "./PolicyChecks";

const SCOPE_LABEL = { once: "One-time", mission: "This mission", session: "This session" } as const;

export function AuthorizationModal() {
  const { authorizingTaskId, mission, agents, closeAuthorization, authorizeTask, denyTask } = useDemo();
  const navigate = useNavigate();
  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  const task = mission.tasks.find((t) => t.id === authorizingTaskId);
  const req = task?.status === "waiting_approval" ? task.request : undefined;
  const open = Boolean(req);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    primaryRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAuthorization();
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>("button");
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previouslyFocused?.focus?.();
    };
  }, [open, closeAuthorization]);

  if (!task || !req) return null;
  const agent = agents.find((a) => a.id === req.agentId);
  const policy = evaluateRequest(req, mission.mandate, mission.committed);
  const denied = policy.decision === "denied";

  return (
    <div className="modalwrap" onClick={(e) => e.target === e.currentTarget && closeAuthorization()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="authz-title" ref={dialogRef}>
        <div className="row">
          <div>
            <span className="badge">AGENTPASS · DEMO</span>
            <h2 id="authz-title" style={{ margin: "8px 0" }}>
              Authorize {agent?.name ?? "agent"}?
            </h2>
          </div>
          <button type="button" className="btn" aria-label="Close" onClick={closeAuthorization}>
            ×
          </button>
        </div>
        <p className="muted">
          {denied
            ? "This request falls outside your mandate and cannot be authorized."
            : "This request is within your mandate, but it needs consequential authority. Identity verification has not run for this demo agent."}
        </p>
        <div className="lineitem row">
          <span>Amount (sandbox)</span>
          <b>${req.amount.toFixed(2)}</b>
        </div>
        <div className="lineitem row">
          <span>Data</span>
          <b>{req.dataScopes.map((s) => s.replace(/_/g, " ")).join(", ")}</b>
        </div>
        <div className="lineitem row">
          <span>Authority</span>
          <b>{SCOPE_LABEL[req.scope]}</b>
        </div>
        <div className="section">
          <PolicyChecks checks={policy.checks} />
        </div>
        <div className="actions" style={{ marginTop: 18, justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={() => denyTask(task.id)}>
            Deny
          </button>
          <button
            type="button"
            ref={primaryRef}
            className="btn primary"
            disabled={denied}
            onClick={() => {
              authorizeTask(task.id);
              setTimeout(() => navigate("/activity"), 700);
            }}
          >
            Authorize once
          </button>
        </div>
      </div>
    </div>
  );
}
