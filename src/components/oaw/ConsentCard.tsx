import { useEffect, useRef } from "react";
import type { OawConsentDecision, OawConsentPrompt } from "../../oaw/lifemissionOaw";

/**
 * The OAW consent card, shown on the runtime's own `onConsent` hook before ANY contact with another
 * site (each hop, including nested ones). Used by the OAW Lab and the LifeMission mission page.
 */
export interface PendingConsent {
  prompt: OawConsentPrompt;
  resolve: (d: OawConsentDecision) => void;
}

export function ConsentCard({ pending }: { pending: PendingConsent }) {
  const { prompt, resolve } = pending;
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), [prompt]);
  return (
    <div className="modalwrap" role="dialog" aria-modal="true" aria-labelledby="oaw-consent-title">
      <div className="modal">
        <h3 id="oaw-consent-title" ref={ref} tabIndex={-1}>
          Contact {prompt.peerLabel}?
        </h3>
        <p className="small">
          The OAW runtime asks before any contact with another site. Allowing it lets this browser fetch <b>{prompt.peerHost}</b>'s published agent network and run it here, on
          the model you chose. The partner receives this request:
        </p>
        <div className="code small">{prompt.requestPreview}{prompt.requestChars > 140 ? "…" : ""}</div>
        <p className="small muted">
          Host: {prompt.peerHost} · {prompt.requestChars} characters · the runtime's limits and peer policy still apply after you allow.
        </p>
        <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn" onClick={() => resolve("decline")}>
            Decline
          </button>
          <button type="button" className="btn" onClick={() => resolve("always")}>
            Always allow this host (until reload)
          </button>
          <button type="button" className="btn primary" onClick={() => resolve("allow")}>
            Allow
          </button>
        </div>
      </div>
    </div>
  );
}

