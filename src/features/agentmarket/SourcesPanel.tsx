import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type MarketSource } from "../../services/api/client";
import type { AgentSourceKind, SourcePreview, SourceTestResult, SyncSummary } from "../../../shared/sources";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "Never");
const HEALTH: Record<MarketSource["lastSyncStatus"], [string, string]> = {
  never: ["Not synced", "grey"],
  success: ["Healthy", ""],
  partial: ["Partial · some invalid", "gold"],
  failed: ["Sync failed", "red"],
};

/** Sync result summary with the affected agents (NEW / CHANGED / UNCHANGED / REMOVED / INVALID). */
export function SyncResult({ summary, title }: { summary: SyncSummary; title?: string }) {
  const registry = summary.indexEntries !== null && summary.indexEntries !== undefined;
  return (
    <div className="callout small" role="status" aria-label="Sync result">
      <b>{summary.status === "failed" ? `${title ?? "Sync"} failed` : `${title ? `${title} sync` : "Sync"} complete`}</b>
      {summary.error && <div>{summary.error}</div>}
      <div className="syncsummary">
        {registry && <span>{summary.indexEntries} index entries checked</span>}
        {registry && <span>{summary.resolved} agents resolved</span>}
        {registry && <span>{summary.compatible} compatible</span>}
        {!registry && <span>{summary.checked} agents checked</span>}
        <span>{summary.new} new</span>
        <span>{summary.changed} updated</span>
        <span>{summary.unchanged} unchanged</span>
        <span>{summary.removed} removed</span>
        {registry && <span>{summary.unsupported} unsupported</span>}
        <span>{summary.invalid} invalid</span>
      </div>
      {summary.agents.length > 0 && (
        <details>
          <summary>Inspect affected agents</summary>
          <ul>
            {summary.agents.map((a) => (
              <li key={`${a.externalIdentity}-${a.classification}`}>
                <b>{a.classification}</b> {a.name} <code>{a.network}</code> <span className="muted">— {a.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** AgentMarket source registry. All testing/fetching/validation happens on the backend. */
export function SourcesPanel({ onViewAgents, onSynced }: { onViewAgents: (s: MarketSource) => void; onSynced: () => void }) {
  const [sources, setSources] = useState<MarketSource[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<SyncSummary | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<AgentSourceKind>("oaw-manifest");
  const [tested, setTested] = useState<SourceTestResult | null>(null);
  const [preview, setPreview] = useState<SourcePreview | null>(null);
  const [lastTitle, setLastTitle] = useState<string | undefined>(undefined);
  const nanda = kind === "nanda-registry";

  const load = useCallback(async () => {
    try {
      setSources(await api.listSources());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load sources.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(null);
    }
  }

  const onTest = (e: FormEvent) => {
    e.preventDefault();
    setPreview(null);
    void act("test", async () => setTested(await api.testSource({ sourceUrl: url, sourceType: kind })));
  };
  const onAdd = () =>
    act("add", async () => {
      const r = await api.addSource({ name, sourceUrl: url, sourceType: kind });
      setLastSync(r.sync);
      setLastTitle(name);
      setPreview(null);
      setAdding(false);
      setTested(null);
      setName("");
      setUrl("");
      await load();
      onSynced();
    });

  return (
    <div className="card sources section" aria-label="Agent sources">
      <div className="row">
        <h3>Agent sources</h3>
        <button type="button" className="btn" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          + Add source
        </button>
      </div>
      <p className="small muted">External sources are synchronized manually. Imported agents keep their publisher's original URLs; LifeMission indexes them.</p>
      {error && <div className="callout small" role="alert">{error}</div>}
      {lastSync && <SyncResult summary={lastSync} title={lastTitle} />}

      {adding && (
        <form className="form section" onSubmit={onTest} aria-label="Add source">
          <label htmlFor="src-name">Source name</label>
          <input id="src-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
          <label htmlFor="src-url">Source URL</label>
          <input
            id="src-url"
            value={url}
            onChange={(e) => { setUrl(e.target.value); setTested(null); setPreview(null); }}
            placeholder={nanda ? "https://api.nandaindex.org" : "https://example.org/agent-manifest.json"}
            required
          />
          <label htmlFor="src-type">Source type</label>
          <select id="src-type" value={kind} onChange={(e) => { setKind(e.target.value as AgentSourceKind); setTested(null); setPreview(null); }}>
            <option value="oaw-manifest">Open Agentic Web manifest (oaw-manifest)</option>
            <option value="nanda-registry">NANDA Registry (nanda-registry)</option>
            <option value="oaw-catalog" disabled>OAW catalog — not supported yet</option>
            <option value="catalog-api" disabled>Catalog API — not supported yet</option>
          </select>
          <div className="actions" style={{ marginTop: 10 }}>
            <button type="submit" className="btn" disabled={!!busy || !url.trim()}>
              {busy === "test" ? "Testing…" : "Test source"}
            </button>
            {nanda && (
              <button
                type="button"
                className="btn"
                disabled={!!busy || !tested?.reachable}
                onClick={() => act("preview", async () => setPreview(await api.previewSource({ sourceUrl: url, sourceType: kind, limit: 20 })))}
              >
                {busy === "preview" ? "Resolving…" : "Preview discovered agents"}
              </button>
            )}
            <button
              type="button"
              className="btn primary"
              disabled={!!busy || !tested?.reachable || !tested.valid || !!tested.duplicateOf || !name.trim() || (nanda && !preview)}
              onClick={onAdd}
            >
              {busy === "add" ? "Importing…" : nanda ? "Import compatible agents" : "Import / Add source"}
            </button>
          </div>
          {tested?.registry && (
            <div className="small section" role="status" aria-label="Source test result">
              <div>NANDA reachable ✓</div>
              {tested.duplicateOf && <div className="muted">This source is already registered.</div>}
              <div>Index entries discovered: {tested.registry.indexEntries}{tested.registry.pages > 1 ? ` (${tested.registry.pages} pages)` : ""}</div>
              <div>Enterprise catalogs: {tested.registry.enterpriseCatalogs}</div>
              <div>Direct agent cards: {tested.registry.directAgentCards}</div>
              <div>Other supported entries: {tested.registry.otherSupported}</div>
              <div>Personal agent entries (not imported): {tested.registry.personalEntries}</div>
              <div>Unsupported/unresolvable: {tested.registry.unsupported}</div>
              {tested.error && <div className="muted">{tested.error}</div>}
              <div className="muted">Nothing has been imported. Preview resolves the publisher catalogs and agent cards first.</div>
            </div>
          )}
          {preview && (
            <div className="small section" role="status" aria-label="Preview">
              <b>Preview · first {preview.entriesExamined} of {preview.entriesTotal} index entries</b>
              <table>
                <thead>
                  <tr><th>Agent</th><th>Protocols</th><th>Publisher</th><th>Status</th><th>Execution</th></tr>
                </thead>
                <tbody>
                  {preview.agents.map((a, i) => (
                    <tr key={`${a.externalIdentity ?? a.nandaIdentifier}-${i}`}>
                      <td>
                        <b>{a.name}</b>
                        {a.nandaIdentifier && <div className="muted"><code>{a.nandaIdentifier}</code></div>}
                      </td>
                      <td>{a.protocols.join(", ")}</td>
                      <td>{a.publisher ?? "—"}</td>
                      <td>{a.status === "compatible" ? "✓ compatible" : a.status === "invalid" ? "✕ invalid" : "– unsupported"}<div className="muted">{a.reason}</div></td>
                      <td>{a.executionSupported ? "Supported" : "Adapter not supported"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {tested && !tested.registry && (
            <div className="small section" role="status" aria-label="Source test result">
              <div>{tested.reachable ? "Source reachable ✓" : "Source not reachable ✕"}</div>
              {tested.error && <div className="muted">{tested.error}</div>}
              {tested.duplicateOf && <div className="muted">This source is already registered.</div>}
              <div>Agents discovered: {tested.discovered}</div>
              <div>Valid: {tested.valid}</div>
              <div>Invalid: {tested.invalid}</div>
              <ul>
                {tested.agents.map((a) => (
                  <li key={a.externalIdentity}>
                    {a.valid ? "✓" : "✕"} {a.name} <code>{a.network}</code> → <code>{a.frontMan}</code>
                    {a.valid && <span className="muted"> · {a.available ? "network loads" : "network did not load"}</span>}
                    {!a.valid && a.errors[0] && <span className="muted"> · {a.errors[0]}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </form>
      )}

      {sources && (
        <table className="section">
          <thead>
            <tr>
              <th>Source</th>
              <th>Type</th>
              <th>URL</th>
              <th>Status</th>
              <th>Agents</th>
              <th>Last synced</th>
              <th>Health</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => {
              const [health, cls] = HEALTH[s.lastSyncStatus];
              return (
                <tr key={s.id}>
                  <td><b>{s.name}</b></td>
                  <td><code>{s.sourceType}</code></td>
                  <td className="url small">{s.sourceUrl}</td>
                  <td>{s.enabled ? "Enabled" : "Disabled"}</td>
                  <td>{s.importedAgentCount}{s.invalidAgentCount ? ` (+${s.invalidAgentCount} invalid)` : ""}</td>
                  <td className="small">{when(s.lastSyncAt)}</td>
                  <td><span className={`badge ${cls}`} title={s.lastSyncError ?? ""}>{health}</span></td>
                  <td>
                    <div className="actions" style={{ flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn"
                        disabled={!!busy || !s.enabled}
                        onClick={() => act(`sync-${s.id}`, async () => { setLastSync(await api.syncSource(s.id)); setLastTitle(s.name); await load(); onSynced(); })}
                      >
                        {busy === `sync-${s.id}` ? "Syncing…" : "Sync now"}
                      </button>
                      <button type="button" className="btn" onClick={() => onViewAgents(s)}>View agents</button>
                      {s.ownedByYou && (
                        <button
                          type="button"
                          className="btn"
                          disabled={!!busy}
                          onClick={() => act(`toggle-${s.id}`, async () => { await api.setSourceEnabled(s.id, !s.enabled); await load(); onSynced(); })}
                        >
                          {s.enabled ? "Disable" : "Enable"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!sources.length && (
              <tr>
                <td colSpan={8} className="muted">No sources yet. Add an Open Agentic Web manifest to start.</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
