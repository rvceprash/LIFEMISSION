import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useDemo } from "../../app/providers/DemoProvider";
import { analyzeBusiness, toAgent, toManifest, type AgentifyAnalysis } from "../../demo/agentify";

const STEPS = [
  ["1. Analyze", "Understand business and possible actions."],
  ["2. Generate", "Create manifest + network definition."],
  ["3. Verify", "Create AgentPass identity and validate."],
  ["4. Publish", "List capabilities in AgentMarket."],
];

export function AgentifyPage() {
  const navigate = useNavigate();
  const { publishAgent, toast, logEvent } = useDemo();
  const [url, setUrl] = useState("https://bluegrassbakery.example");
  const [actions, setActions] = useState("Browse products, check store hours, request a custom cake quote, place an order.");
  const [analysis, setAnalysis] = useState<AgentifyAnalysis | null>(null);
  const [showArtifacts, setShowArtifacts] = useState(true);
  const step = analysis ? 2 : 1;

  function onAnalyze(e: FormEvent) {
    e.preventDefault();
    const result = analyzeBusiness(url, actions);
    setAnalysis(result);
    logEvent("Agentify", `Analyzed ${result.businessName}: ${result.capabilities.length} capabilities proposed (demo heuristic).`);
    toast(`${result.capabilities.length} agent capabilities proposed`);
  }

  function onPublish() {
    if (!analysis) return;
    publishAgent(toAgent(analysis));
    toast("Published to AgentMarket demo registry · AgentPass identity not yet issued");
    setTimeout(() => navigate("/business"), 800);
  }

  return (
    <section>
      <div className="grid g2">
        <div className="card">
          <span className="badge gold">BUSINESS ONBOARDING</span>
          <h2>Make your website agent-ready</h2>
          <p className="muted">
            Enter an existing business site. Agentify proposes capabilities and generates the artifacts needed to
            participate in the open agent economy.
          </p>
          <form className="form" onSubmit={onAnalyze}>
            <label htmlFor="af-url">Business website</label>
            <input id="af-url" value={url} onChange={(e) => setUrl(e.target.value)} required />
            <label htmlFor="af-actions">What should agents be able to do?</label>
            <textarea id="af-actions" rows={3} value={actions} onChange={(e) => setActions(e.target.value)} required />
            <button type="submit" className="btn primary" style={{ marginTop: 14 }}>
              Analyze website →
            </button>
          </form>
        </div>
        <div className="card">
          <h3>Onboarding path</h3>
          <div className="stepper" aria-label={`Step ${step} of ${STEPS.length}`}>
            {STEPS.map((_, i) => (
              <i key={i} className={i < step ? "on" : ""} />
            ))}
          </div>
          <div className="list">
            {STEPS.map(([title, desc]) => (
              <div key={title} className="lineitem">
                <b>{title}</b>
                <div className="small muted">{desc}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {analysis && (
        <div className="section">
          <div className="grid g2">
            <div className="card">
              <span className="badge">ANALYSIS COMPLETE · DEMO HEURISTIC</span>
              <h3>{analysis.businessName}</h3>
              <p className="small muted">No website was fetched — capabilities are derived from your description.</p>
              <div className="list">
                {analysis.capabilities.map((c) => (
                  <div key={c.id} className="lineitem row">
                    <span>
                      {c.id} <span className="small muted">· {c.maturity}</span>
                    </span>
                    <span className={`badge ${c.requiresApproval ? "gold" : ""}`}>
                      {c.requiresApproval ? "Approval required" : "Suggested"}
                    </span>
                  </div>
                ))}
              </div>
              <div className="actions" style={{ marginTop: 14 }}>
                <button type="button" className="btn" onClick={() => setShowArtifacts((s) => !s)} aria-expanded={showArtifacts}>
                  {showArtifacts ? "Hide" : "Preview"} artifacts
                </button>
                <button type="button" className="btn primary" onClick={onPublish} disabled={!analysis.capabilities.length}>
                  Publish (demo)
                </button>
              </div>
            </div>
            {showArtifacts && (
              <div className="card">
                <h3>Generated agent definition</h3>
                <pre className="code" style={{ margin: 0 }}>
                  {JSON.stringify(toManifest(analysis), null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
