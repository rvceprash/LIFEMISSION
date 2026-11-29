import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { useAuth } from "../../app/providers/AuthProvider";
import { api, ApiError, type MarketAgent } from "../../services/api/client";
import { oawReadiness, pricingLabel, type AgentifyDraft, type AnalyzeStage } from "../../../shared/agentify";
import { CheckRow, OawReadinessRows } from "../../components/agent/CapabilityBadges";
import { onboardingSteps } from "./onboarding";
import { PricingEditor } from "./PricingEditor";
import { CapabilityReview } from "./CapabilityReview";
import { ArtifactsPanel } from "./ArtifactsPanel";
import { ExistingSitePanel } from "./ExistingSitePanel";

/** The draft being worked on is remembered per user, so a refresh resumes it from the backend. */
const draftKey = (uid: string) => `lifemission.agentify.draft.${uid}`;

const STAGES: [AnalyzeStage, string][] = [
  ["VERIFYING_WEBSITE", "Verifying website…"],
  ["PROBING_AGENTIC_ARTIFACTS", "Checking for an existing agent…"],
  ["ANALYZING_WEBSITE", "Analyzing website…"],
  ["DISCOVERING_CAPABILITIES", "Discovering capabilities…"],
  ["GENERATING_AGENT", "Generating agent…"],
  ["VALIDATING_NETWORK", "Validating network…"],
];

const FETCH_ERRORS = new Set(["DNS_FAILED", "TIMEOUT", "UNREACHABLE", "HTTP_ERROR", "TOO_MANY_REDIRECTS", "TOO_LARGE", "NOT_HTML", "BLOCKED_ADDRESS"]);

export function AgentifyPage() {
  const navigate = useNavigate();
  const { toast, logEvent } = useDemo();
  const { user } = useAuth();
  const uid = user?.uid ?? "anon";
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [demo, setDemo] = useState(false);
  const [stage, setStage] = useState<AnalyzeStage | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [draft, setDraft] = useState<AgentifyDraft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showArtifacts, setShowArtifacts] = useState(false);
  const [published, setPublished] = useState<MarketAgent | null>(null);

  const analyzing = stage !== null;
  const { flow, steps } = onboardingSteps(draft);
  const doneCount = steps.filter((s) => s.done).length;

  // Resume the persisted draft after a refresh; progress is re-derived from the backend's state.
  useEffect(() => {
    const id = localStorage.getItem(draftKey(uid));
    if (!id) return;
    let live = true;
    api
      .getDraft(id)
      .then((d) => live && setDraft((cur) => cur ?? d))
      .catch(() => localStorage.removeItem(draftKey(uid)));
    return () => {
      live = false;
    };
  }, [uid]);

  async function onAnalyze(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    setDraft(null);
    setPublished(null);
    setShowArtifacts(false);
    localStorage.removeItem(draftKey(uid));
    setStage("VERIFYING_WEBSITE");
    try {
      const d = await api.analyze({ url, businessDescription: description, demo }, (ev) => ev.type === "stage" && setStage(ev.stage));
      setDraft(d);
      if (!d.demo) localStorage.setItem(draftKey(uid), d.id);
      logEvent(
        "Agentify",
        d.resultType === "existing-agentic-site"
          ? `${d.website.finalUrl} already publishes its own agent (${d.businessName}); nothing was generated.`
          : `Analyzed ${d.website.finalUrl}: ${d.capabilities.length} capabilities detected${d.demo ? " (demo fixture)" : ""}.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, "ERROR", "Analysis failed."));
    } finally {
      setStage(null);
    }
  }

  async function run(label: string, fn: () => Promise<AgentifyDraft>) {
    setBusy(label);
    try {
      setDraft(await fn());
    } catch (err) {
      toast(err instanceof Error ? err.message : "Request failed");
    } finally {
      setBusy(null);
    }
  }

  async function onPublish() {
    if (!draft) return;
    setBusy("publish");
    try {
      const agent = await api.publishDraft(draft.id);
      setPublished(agent);
      setDraft({ ...draft, status: "PUBLISHED", publishedAgentId: agent.id });
      const verb = agent.type === "open-agentic-web" ? "imported to" : "published to";
      logEvent("Agentify", `${agent.name} ${verb} the AgentMarket registry (${agent.capabilityIds.length} capabilities).`);
      toast(agent.type === "open-agentic-web" ? "Imported to AgentMarket" : "Published to AgentMarket");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Publish failed");
    } finally {
      setBusy(null);
    }
  }

  const c = draft?.checks;
  const accepted = draft?.capabilities.filter((x) => x.accepted) ?? [];
  const existing = draft?.resultType === "existing-agentic-site" ? draft.existing ?? null : null;
  const blockers = existing
    ? ([
        c?.website.state !== "pass" && "Website must be verified as reachable.",
        c?.oawManifest.state !== "pass" && "The site's published manifest must validate.",
        c?.oawNetwork.state !== "pass" && "The site's published network must validate.",
        c?.agentPassRecord.state !== "pass" && "AgentPass verification record must exist.",
        c?.reviewed.state !== "pass" && "Confirm you reviewed the site's published agent.",
      ].filter(Boolean) as string[])
    : draft
    ? [
        draft.demo && "Demo-mode analyses cannot be published.",
        c?.website.state !== "pass" && !draft.demo && "Website must be verified as reachable.",
        !accepted.length && "Accept at least one capability.",
        c?.oawNetwork.state !== "pass" && "OAW network must validate.",
        c?.oawManifest.state !== "pass" && "OAW manifest must validate.",
        c?.agentPassRecord.state !== "pass" && !draft.demo && "AgentPass verification record must exist.",
        c?.reviewed.state !== "pass" && "Confirm you reviewed the capabilities.",
        !draft.demo && (!draft.pricing || draft.pricing.type === "unspecified") && "Set the listing's pricing.",
      ].filter(Boolean) as string[]
    : [];
  const canPublish = !!draft && !blockers.length && !busy && draft.status !== "PUBLISHED";

  return (
    <section>
      <div className="grid g2">
        <div className="card">
          <span className="badge gold">BUSINESS ONBOARDING</span>
          <h2>Make your website agent-ready</h2>
          <p className="muted">
            Enter an existing business site. Agentify verifies it, analyzes its real pages, proposes capabilities and generates the Open
            Agentic Web artifacts needed to participate in the agent economy.
          </p>
          <form className="form" onSubmit={onAnalyze}>
            <label htmlFor="af-url">Business website</label>
            <input
              id="af-url"
              value={demo ? "demo-travel.example (bundled demo site)" : url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="example.com"
              disabled={demo || analyzing}
              required={!demo}
              autoComplete="url"
            />
            <label htmlFor="af-actions">What should agents be able to do? (optional)</label>
            <textarea
              id="af-actions"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Search flights, compare fares, book tickets."
              disabled={analyzing}
            />
            <label className="capcheck" style={{ marginTop: 12 }}>
              <input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} disabled={analyzing} />
              <span>
                Demo mode <span className="small muted">— analyzes a bundled fictional site; results are labeled DEMO and cannot be published</span>
              </span>
            </label>
            <button type="submit" className="btn primary" style={{ marginTop: 14 }} disabled={analyzing}>
              {analyzing ? "Analyzing…" : "Analyze website →"}
            </button>
          </form>
        </div>
        <div className="card">
          <h3>Onboarding path</h3>
          <div className="stepper" aria-label={`${doneCount} of ${steps.length} steps complete`} data-flow={flow}>
            {steps.map((s) => (
              <i key={s.title} className={s.done ? "on" : ""} />
            ))}
          </div>
          <div className="list">
            {steps.map((s) => (
              <div key={s.title} className="lineitem" data-done={s.done}>
                <b>
                  {s.done ? "✓ " : ""}
                  {s.title}
                </b>
                <span className="visually-hidden">{s.done ? " complete" : " not complete"}</span>
                <div className="small muted">{s.description}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {analyzing && (
        <div className="section card" role="status" aria-live="polite">
          <span className="badge blue">{STAGES.find(([s]) => s === stage)?.[1].toUpperCase()}</span>
          <ol className="stages">
            {STAGES.map(([s, label], i) => {
              const cur = STAGES.findIndex(([x]) => x === stage);
              const state = i < cur ? "pass" : i === cur ? "current" : "pending";
              return (
                <li key={s} className={`stage ${state}`}>
                  <i aria-hidden="true">{state === "pass" ? "✓" : state === "current" ? "◉" : "○"}</i> {label.replace("…", "")}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {error && (
        <div className="section card" role="alert">
          <span className="badge red">{error.code === "NO_CAPABILITIES" ? "NO CAPABILITIES IDENTIFIED" : "ANALYSIS STOPPED"}</span>
          {FETCH_ERRORS.has(error.code) && <h3 style={{ marginBottom: 4 }}>Website could not be verified.</h3>}
          <p>{error.message}</p>
          <p className="small muted">No capabilities were generated and nothing can be published.</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => onAnalyze()}>
              Retry
            </button>
            {!demo && (
              <button type="button" className="btn" onClick={() => setDemo(true)}>
                Use demo mode instead
              </button>
            )}
          </div>
        </div>
      )}

      {draft && c && (
        <div className="section">
          {draft.status === "PUBLISHED" && (
            <div className="callout" style={{ marginBottom: 16 }} role="status">
              <b>{existing ? "Imported to AgentMarket." : "Published to AgentMarket."}</b> {published?.name ?? (existing ? existing.brand : draft.businessName)} is in the
              registry{existing ? ", linked to the publisher's original URLs" : ""}.
              {!existing && (
                <button type="button" className="btn primary" style={{ marginLeft: 8 }} onClick={() => navigate("/market")}>
                  Open AgentMarket
                </button>
              )}
            </div>
          )}
          <div className="grid g2">
            <div className="card">
              {draft.demo ? (
                <span className="badge gold">DEMO ANALYSIS · NOT PUBLISHABLE</span>
              ) : existing ? (
                <span className="badge blue">EXISTING AGENTIC SITE · OPEN AGENTIC WEB</span>
              ) : (
                <span className="badge">ANALYSIS COMPLETE</span>
              )}
              <h3 style={{ marginBottom: 2 }}>{draft.businessName}</h3>
              <p className="small muted" style={{ marginTop: 0 }}>
                {draft.demo ? draft.website.finalUrl : (
                  <a href={draft.website.finalUrl} target="_blank" rel="noopener noreferrer">
                    {draft.website.finalUrl}
                  </a>
                )}
              </p>
              <div className="summary">
                <div className="row"><span>Website</span><b>{draft.demo ? "– Demo fixture" : c.website.ok ? `✓ Reachable${draft.website.https ? " · HTTPS" : ""}` : "✕ Not verified"}</b></div>
                <div className="row"><span>Capabilities</span><b>{existing ? `${draft.capabilities.length} published by the site` : `${draft.capabilities.length} detected · ${accepted.length} accepted`}</b></div>
                <div className="row"><span>Pricing</span><b>{pricingLabel(draft.pricing)}</b></div>
                <div className="row"><span>Integration</span><b>{draft.integrationLevel === "native-agentic" ? "Native agentic (site publishes its own OAW agent)" : "Partial · companion"}</b></div>
                {existing ? (
                  <OawReadinessRows readiness={oawReadiness(draft.capabilities)} />
                ) : (
                  <div className="row"><span>Execution readiness</span><b>{accepted.filter((x) => x.executable).length}/{accepted.length} executable</b></div>
                )}
              </div>

              {existing ? (
                <>
                  <p className="small muted section">
                    This website already publishes its own Open Agentic Web agent. Agentify did not generate a companion; the site's identity,
                    network, peers, runtime and actions are preserved as published. Importing lists it in AgentMarket using its original URLs.
                  </p>
                  <ExistingSitePanel site={existing} capabilities={draft.capabilities} />
                </>
              ) : (
                <>
                  <h3 className="section">Detected capabilities</h3>
                  <CapabilityReview
                    capabilities={draft.capabilities}
                    disabled={!!busy || draft.status === "PUBLISHED"}
                    onToggle={(id, acc) => run("edit", () => api.updateDraft(draft.id, { capabilities: [{ id, accepted: acc }] }))}
                    onDescription={(id, d) => run("edit", () => api.updateDraft(draft.id, { capabilities: [{ id, description: d }] }))}
                  />
                </>
              )}
              <label className="capcheck section">
                <input
                  type="checkbox"
                  checked={c.reviewed.state === "pass"}
                  disabled={!!busy || !accepted.length || draft.status === "PUBLISHED"}
                  onChange={(e) => run("review", () => api.updateDraft(draft.id, { reviewed: e.target.checked }))}
                />
                <span>{existing ? "I reviewed this site's published agent" : "I reviewed these capabilities and their evidence"}</span>
              </label>

              {!existing && !draft.demo && (
                <PricingEditor
                  key={draft.id}
                  pricing={draft.pricing}
                  disabled={!!busy || draft.status === "PUBLISHED"}
                  onSave={(pricing) => run("pricing", () => api.updateDraft(draft.id, { pricing }))}
                />
              )}

              <div className="actions" style={{ marginTop: 14, flexWrap: "wrap" }}>
                {!existing && (
                  <button type="button" className="btn" aria-expanded={showArtifacts} onClick={() => setShowArtifacts((s) => !s)}>
                    {showArtifacts ? "Hide artifacts" : "Review artifacts"}
                  </button>
                )}
                <button type="button" className="btn" disabled={!!busy || (!existing && !draft.artifacts)} onClick={() => run("test", () => api.testDraft(draft.id))}>
                  {busy === "test" ? "Testing…" : existing ? "Test network load" : "Test agent"}
                </button>
                {existing && draft.status === "PUBLISHED" ? (
                  <button type="button" className="btn primary" onClick={() => navigate("/market")}>
                    View in AgentMarket →
                  </button>
                ) : (
                  <button type="button" className="btn primary" disabled={!canPublish} onClick={onPublish}>
                    {existing
                      ? busy === "publish" ? "Importing…" : "Import to AgentMarket"
                      : draft.status === "PUBLISHED" ? "Published" : busy === "publish" ? "Publishing…" : "Publish to AgentMarket"}
                  </button>
                )}
              </div>
              {blockers.length > 0 && draft.status !== "PUBLISHED" && (
                <ul className="small muted blockers" aria-label={existing ? "Import requirements" : "Publishing requirements"}>
                  {blockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card">
              <h3>Verification</h3>
              <CheckRow label="Website" result={c.website} />
              <CheckRow label="Capabilities" result={c.capabilities} />
              <CheckRow label="Capabilities reviewed" result={c.reviewed} />
              <CheckRow label="Agent definition" result={c.definition} />
              <CheckRow label={existing ? "Published OAW network" : "OAW network"} result={c.oawNetwork} />
              <CheckRow label={existing ? "Published OAW manifest" : "OAW manifest + links"} result={c.oawManifest} />
              <CheckRow label="AgentPass record" result={c.agentPassRecord} />
              <CheckRow label="Network load test" result={c.networkLoad} />
              <CheckRow label={existing ? "Runtime" : "Execution"} result={c.execution} />
              <CheckRow label="Domain ownership" result={c.domainOwnership} />
              <p className="small muted">Only checks backed by evidence are marked ✓. Verification status: {draft.verificationStatus.replace("_", " ").toLowerCase()}.</p>
            </div>
          </div>
          {showArtifacts && !existing && (
            <div className="card section">
              <h3>Generated artifacts</h3>
              <ArtifactsPanel draft={draft} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
