import type { PolicyCheck } from "../../demo/policy";

export function PolicyChecks({ checks }: { checks: PolicyCheck[] }) {
  return (
    <>
      {checks.map((c) => {
        const cls = !c.ok ? "fail" : c.needsApproval ? "warn" : "";
        const mark = !c.ok ? "✕" : c.needsApproval ? "!" : "✓";
        return (
          <div key={c.label} className={`check ${cls}`}>
            <i aria-hidden="true">{mark}</i>
            <div>
              <b>{c.label}</b>
              <span className="visually-hidden">{!c.ok ? " — failed" : c.needsApproval ? " — needs your approval" : " — passed"}</span>
              {c.detail && <div className="small muted">{c.detail}</div>}
            </div>
          </div>
        );
      })}
    </>
  );
}

/**
 * Identity checks are NOT implemented yet. The prototype showed them as passed;
 * here they're shown honestly as "not run" until the backend verifier exists.
 */
export function IdentityChecks({ isDemo }: { isDemo: boolean }) {
  const items = [
    ["Passport signature", "Backend signature verification not yet implemented"],
    ["Manifest integrity", "Declared capabilities vs registered identity"],
    ["Network reachable", "Peer endpoint health check"],
  ];
  return (
    <>
      {items.map(([label, detail]) => (
        <div key={label} className="check warn">
          <i aria-hidden="true">–</i>
          <div>
            <b>
              {label}: {isDemo ? "not run (demo agent)" : "pending"}
            </b>
            <div className="small muted">{detail}</div>
          </div>
        </div>
      ))}
    </>
  );
}
