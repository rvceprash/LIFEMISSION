import { createHash, randomUUID } from "node:crypto";
import type {
  AgentifyDraft,
  ExistingAgenticSite,
  OawExecutionPlan,
  PeerResolution,
  AnalyzeStage,
  CheckResult,
  DraftChecks,
  RegistryAgent,
  VerificationStatus,
  WebsiteEvidence,
} from "../../shared/agentify";
import { AgentifyError } from "../net/errors";
import { normalizeUrl, safeFetch, type SafeFetchOptions } from "../net/safeFetch";
import { extractPage, mergePages } from "./extract";
import { discoverCapabilities } from "./discover";
import { generateArtifacts, serveArtifact } from "./generate";
import { simulatePeerLoad, validateArtifacts, type OawValidation } from "../oaw/validate";
import { DEMO_HTML, DEMO_URL } from "./demoFixture";
import { discoverExistingAgenticSite, resolvePeerNetwork } from "../oaw/existing";
import { evaluateCapability } from "../agentpass/policy";
import { EXTERNAL_UNSPECIFIED_PRICING, type AgentPricing } from "../../shared/agentify";
import {
  VALIDATOR,
  availabilityFromLoad,
  capabilitiesFromExisting,
  hasLivePath,
  isDiscoverable,
  registryIdForNetwork,
  removePath,
  upsertExternalAgent,
} from "../registry/externalAgents";
import { parseOwnerPricing } from "./pricing";
import type { Store, VerificationRecord } from "../store/types";

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export interface ServiceDeps {
  store: Store;
  fetchOptions?: SafeFetchOptions;
  publicBaseUrl: string;
  now?: () => Date;
  /** Max extra same-origin pages to inspect (small, intentional crawl). */
  maxExtraPages?: number;
  /** How long an imported agent's verification is trusted before a full revalidation (default 24 h). */
  verificationTtlMs?: number;
}


const check = (state: CheckResult["state"], detail: string, errors?: string[]): CheckResult => ({
  ok: state === "pass",
  state,
  detail,
  ...(errors?.length ? { errors } : {}),
});

export const agentIdForOrigin = (origin: string) => `agf-${createHash("sha256").update(origin).digest("hex").slice(0, 12)}`;
export const isExisting = (d: AgentifyDraft) => d.resultType === "existing-agentic-site" && !!d.existing;

export function createAgentifyService(deps: ServiceDeps) {
  const { store } = deps;
  const now = () => (deps.now ? deps.now() : new Date()).toISOString();
  const maxExtra = deps.maxExtraPages ?? 3;
  const discoverOpts = () => ({ fetchOptions: deps.fetchOptions, now, callerOrigin: new URL(deps.publicBaseUrl).origin });

  async function fetchSite(input: string, crawl = true): Promise<{ website: WebsiteEvidence; html: string; extraHtml: { html: string; path: string; url: string }[] }> {
    const fetchedAt = now();
    const res = await safeFetch(input, deps.fetchOptions);
    const finalUrl = new URL(res.finalUrl);
    const { candidatePaths } = extractPage(res.body, res.finalUrl, finalUrl.pathname);

    // Small, same-origin follow-up crawl. Failures are ignored; every fetch is SSRF-checked.
    const extraHtml: { html: string; path: string; url: string }[] = [];
    for (const path of crawl ? candidatePaths.slice(0, maxExtra) : []) {
      try {
        const u = new URL(path, finalUrl.origin);
        const r = await safeFetch(u.toString(), { ...deps.fetchOptions, maxRedirects: 1 });
        if (new URL(r.finalUrl).origin === finalUrl.origin) extraHtml.push({ html: r.body, path, url: r.finalUrl });
      } catch {
        /* optional page */
      }
    }
    return {
      html: res.body,
      extraHtml,
      website: {
        inputUrl: input,
        normalizedUrl: res.url,
        finalUrl: res.finalUrl,
        reachable: true,
        https: finalUrl.protocol === "https:",
        httpStatus: res.status,
        redirects: res.redirects,
        title: "",
        description: "",
        evidence: {
          fetched: true,
          contentType: res.contentType,
          bytes: res.bytes,
          pagesAnalyzed: [finalUrl.pathname, ...extraHtml.map((e) => e.path)],
          fetchedAt,
        },
      },
    };
  }

  function computeChecks(d: AgentifyDraft, v: OawValidation | null, verification: VerificationRecord | null, networkLoad?: CheckResult): DraftChecks {
    const accepted = d.capabilities.filter((c) => c.accepted);
    const executable = accepted.filter((c) => c.executable).length;
    return {
      website: d.demo
        ? check("na", "Demo mode — no website was fetched.")
        : d.website.reachable
          ? check("pass", `Reachable · HTTP ${d.website.httpStatus}${d.website.https ? " · HTTPS" : " · not HTTPS"} · analyzed ${d.website.evidence.pagesAnalyzed.length} page(s)`)
          : check("fail", "Website could not be verified."),
      capabilities: accepted.length
        ? check("pass", `${d.capabilities.length} detected · ${accepted.length} accepted`)
        : check("fail", "No capabilities accepted."),
      reviewed: d.reviewedAt ? check("pass", "Reviewed by you") : check("pending", "Review and confirm the capabilities"),
      definition: d.definition ? check("pass", "Generated") : check("pending", "Not generated"),
      oawNetwork: v ? (v.networkValid ? check("pass", "Valid (official runtime validator)") : check("fail", "Invalid", v.networkErrors)) : check("pending", "Not validated"),
      oawManifest: v ? (v.manifestValid ? check("pass", "Valid") : check("fail", "Invalid", [...v.manifestErrors, ...v.linksErrors])) : check("pending", "Not validated"),
      agentPassRecord: verification
        ? check(verification.status === "FAILED" ? "fail" : "pass", `Record ${verification.id.slice(0, 8)} · ${verification.status.replace("_", " ").toLowerCase()}`)
        : check("pending", d.demo ? "Not created in demo mode" : "Not created"),
      networkLoad: networkLoad ?? d.checks?.networkLoad ?? check("pending", "Not tested"),
      execution: executable
        ? check("pending", `${executable}/${accepted.length} executable · not tested`)
        : check("na", `Not tested — 0/${accepted.length} executable (no approved integration)`),
      domainOwnership: check("pending", "Not verified (domain ownership verification is not implemented yet)"),
    };
  }

  function existingChecks(d: AgentifyDraft, s: ExistingAgenticSite, verification: VerificationRecord | null, networkLoad?: CheckResult): DraftChecks {
    const tools = s.actions?.tools ?? [];
    const netErrors = s.networks.flatMap((n) => n.errors.map((e) => `${n.name || "network"}: ${e}`));
    const shared = tools.filter((t) => t.sharedWithPeers).length;
    return {
      website: d.website.reachable
        ? check("pass", `Reachable · HTTP ${d.website.httpStatus}${d.website.https ? " · HTTPS" : " · not HTTPS"}`)
        : check("fail", "Website could not be verified."),
      capabilities: d.capabilities.length
        ? check("pass", `${d.capabilities.length} published by the site (${s.networks.length} network, ${tools.length} site actions)`)
        : check("fail", "The site publishes no networks or actions."),
      reviewed: d.reviewedAt ? check("pass", "Reviewed by you") : check("pending", "Review the site's published agent"),
      definition: check("na", "Not generated — the site publishes its own agent; LifeMission does not replace it."),
      oawNetwork: s.networks.length && s.networks.every((n) => n.valid)
        ? check("pass", `Valid (official runtime validator) · fetched from ${s.networks.map((n) => n.definitionUrl).join(", ")}`)
        : check("fail", "Published network failed validation", netErrors),
      oawManifest: s.manifestValid ? check("pass", `Valid · ${s.manifestUrl}`) : check("fail", "Published manifest is invalid", s.manifestErrors),
      agentPassRecord: verification
        ? check(verification.status === "FAILED" ? "fail" : "pass", `Record ${verification.id.slice(0, 8)} · ${verification.status.replace("_", " ").toLowerCase()}`)
        : check("pending", "Not created"),
      networkLoad: networkLoad ?? d.checks?.networkLoad ?? check("pending", "Not tested — loads the network from its original URL"),
      execution: s.runtime.executable
        ? check("pass", `${s.runtime.selfContained ? "Self-contained runtime" : "Runtime"} on the provider's site · ${shared}/${tools.length} site actions shared with other sites`)
        : check("fail", "Not executable", s.runtime.reasons),
      domainOwnership: check("pending", "Artifacts are served by the site's own origin; your ownership of the domain is not verified"),
    };
  }

  async function upsertVerification(d: AgentifyDraft, agentId: string, valid: boolean, networkErrors: string[], manifestErrors: string[]): Promise<VerificationRecord> {
    const status: VerificationStatus = !d.website.reachable || !valid ? "FAILED" : "PARTIALLY_VERIFIED";
    const verification: VerificationRecord = {
      id: d.verificationId ?? randomUUID(),
      draftId: d.id,
      agentId,
      ownerUid: d.ownerUid,
      status,
      websiteReachable: d.website.reachable,
      https: d.website.https,
      finalUrl: d.website.finalUrl,
      httpStatus: d.website.httpStatus,
      contentSha256: createHash("sha256").update(JSON.stringify(d.existing ?? d.page)).digest("hex"),
      manifestValid: d.existing ? d.existing.manifestValid : false,
      networkValid: networkErrors.length === 0,
      networkErrors,
      manifestErrors,
      domainOwnershipVerified: false,
      executionVerified: false,
      validator: VALIDATOR,
      createdAt: d.verificationId ? (await store.verifications.get(d.verificationId))?.createdAt ?? now() : now(),
      updatedAt: now(),
    };
    await store.verifications.put(verification);
    d.verificationId = verification.id;
    d.verificationStatus = status;
    return verification;
  }

  /** Builds the draft for a site that already publishes OAW artifacts. Generates nothing. */
  async function existingDraft(d: AgentifyDraft, site: ExistingAgenticSite): Promise<AgentifyDraft> {
    d.resultType = "existing-agentic-site";
    d.existing = site;
    d.businessName = site.brand;
    d.integrationLevel = "native-agentic";
    d.pricing = EXTERNAL_UNSPECIFIED_PRICING;
    d.capabilities = capabilitiesFromExisting(site);
    d.definition = null;
    d.artifacts = null;
    const networkErrors = site.networks.flatMap((n) => n.errors);
    const valid = site.manifestValid && site.networks.length > 0 && networkErrors.length === 0;
    d.status = valid ? "VALIDATED" : "ANALYZED";
    const agentId = site.networks[0]?.name ? registryIdForNetwork(site, site.networks[0]) : "oaw-unidentified";
    const verification = await upsertVerification(d, agentId, valid, networkErrors, site.manifestErrors);
    d.checks = existingChecks(d, site, verification);
    d.updatedAt = now();
    return d;
  }

  /** Loads every published network from its ORIGINAL URL like a peer runtime (spec §3.2). */
  async function peerLoad(site: ExistingAgenticSite): Promise<{ result: CheckResult; resolutions: PeerResolution[] }> {
    const resolutions = await Promise.all(site.networks.map((n) => resolvePeerNetwork(n.peerUrl, discoverOpts())));
    const ok = resolutions.length > 0 && resolutions.every((r) => r.ok);
    return {
      resolutions,
      result: ok
        ? check("pass", `Loads like a peer from its original URL: ${resolutions.map((r) => `${r.network} → ${r.frontMan}`).join(", ")}`)
        : check("fail", "Peer load from the original URL failed", resolutions.flatMap((r) => r.errors)),
    };
  }

  /** (Re)generates artifacts, validates them and upserts the verification record. */
  async function generateAndValidate(d: AgentifyDraft, onStage: (s: AnalyzeStage) => void = () => {}): Promise<AgentifyDraft> {
    const origin = new URL(d.website.finalUrl || d.website.normalizedUrl).origin;
    const agentId = d.demo ? `demo-${d.id.slice(0, 8)}` : agentIdForOrigin(origin);
    const { definition, artifacts } = generateArtifacts({
      agentId,
      businessName: d.businessName,
      website: d.website,
      capabilities: d.capabilities,
      integrationLevel: d.integrationLevel,
      publicBaseUrl: deps.publicBaseUrl,
      now: now(),
    });
    onStage("VALIDATING_NETWORK");
    const v = validateArtifacts(artifacts);
    const valid = v.networkValid && v.manifestValid;
    const readiness = valid ? "validated" : "generated";
    d.capabilities = d.capabilities.map((c) => ({ ...c, readiness: c.executable ? "executable" : c.accepted ? readiness : "detected" }));
    definition.capabilities = definition.capabilities.map((c) => ({ ...c, readiness }));
    definition.verification.manifestValid = v.manifestValid;
    definition.verification.networkValid = v.networkValid;
    definition.agent.status = valid ? "VALIDATED" : "GENERATED";

    d.definition = definition;
    d.artifacts = artifacts;
    d.status = valid ? "VALIDATED" : "GENERATED";

    let verification: VerificationRecord | null = null;
    if (!d.demo) {
      const status: VerificationStatus = !d.website.reachable || !valid ? "FAILED" : "PARTIALLY_VERIFIED";
      verification = {
        id: d.verificationId ?? randomUUID(),
        draftId: d.id,
        agentId,
        ownerUid: d.ownerUid,
        status,
        websiteReachable: d.website.reachable,
        https: d.website.https,
        finalUrl: d.website.finalUrl,
        httpStatus: d.website.httpStatus,
        contentSha256: d.page.textSample ? createHash("sha256").update(JSON.stringify(d.page)).digest("hex") : "",
        manifestValid: v.manifestValid,
        networkValid: v.networkValid,
        networkErrors: v.networkErrors,
        manifestErrors: [...v.manifestErrors, ...v.linksErrors],
        domainOwnershipVerified: false,
        executionVerified: false,
        validator: VALIDATOR,
        createdAt: d.verificationId ? (await store.verifications.get(d.verificationId))?.createdAt ?? now() : now(),
        updatedAt: now(),
      };
      await store.verifications.put(verification);
      d.verificationId = verification.id;
      d.verificationStatus = status;
    }
    d.checks = computeChecks(d, v, verification, check("pending", "Not tested"));
    d.updatedAt = now();
    return d;
  }

  function newDraft(uid: string, demo: boolean, description: string, website: WebsiteEvidence, page: AgentifyDraft["page"]): AgentifyDraft {
    return {
      id: randomUUID(),
      ownerUid: uid,
      demo,
      resultType: "non-agentic-site",
      existing: null,
      status: "ANALYZED",
      businessName: page.businessName,
      businessDescription: description,
      website,
      page,
      integrationLevel: "companion",
      capabilities: [],
      reviewedAt: null,
      definition: null,
      artifacts: null,
      checks: {} as DraftChecks,
      verificationId: null,
      verificationStatus: "UNVERIFIED",
      publishedAgentId: null,
      createdAt: now(),
      updatedAt: now(),
    };
  }

  async function ownedDraft(uid: string, id: string): Promise<AgentifyDraft> {
    const d = await store.drafts.get(id);
    // Same response for "missing" and "not yours" so draft ids cannot be probed.
    if (!d || d.ownerUid !== uid) throw new HttpError(404, "NOT_FOUND", "Draft not found.");
    return d;
  }

  /** Lists an existing agentic site in AgentMarket, pointing at the publisher's ORIGINAL URLs. */
  async function importExisting(uid: string, d: AgentifyDraft): Promise<RegistryAgent> {
    const fail = (msg: string): never => {
      throw new HttpError(422, "VALIDATION_FAILED", msg);
    };
    // Re-fetch and re-validate from the original URLs at import time; never trust stored state.
    const fresh = await discoverExistingAgenticSite(d.existing!.manifestUrl, "", discoverOpts());
    if (!fresh || fresh.manifestUrl !== d.existing!.manifestUrl) fail("The site's agent-manifest.json is no longer published at its original URL.");
    if (!fresh!.manifestValid) fail("The site's agent-manifest.json failed validation.");
    if (!fresh!.networks.length || !fresh!.networks.every((n) => n.valid)) fail("The site's published network failed validation.");
    if (!d.reviewedAt) fail("Review the site's published agent before importing it.");
    await existingDraft(d, fresh!);
    const load = await peerLoad(fresh!);
    d.checks.networkLoad = load.result;
    if (!load.result.ok) {
      await store.drafts.put(d);
      fail("The network could not be loaded from its original URL.");
    }
    const verification = d.verificationId ? await store.verifications.get(d.verificationId) : null;
    if (!verification || verification.status === "FAILED") fail("AgentPass verification record is missing or failed.");

    // Same registry model and identity as AgentMarket source sync (server/registry/externalAgents.ts).
    const at = now();
    const primary = fresh!.networks[0];
    const result = await upsertExternalAgent(
      store,
      {
        site: fresh!,
        network: primary,
        load: load.resolutions.find((r) => r.network === primary.name) ?? null,
        ingestion: { kind: "agentify", sourceId: null, sourceType: null, sourceUrl: null },
        actorUid: uid,
        draftId: d.id,
        verificationId: verification!.id,
        websiteReachable: d.website.reachable,
        httpStatus: d.website.httpStatus,
      },
      at,
    );
    if (!result.agent) fail(result.reason);
    d.status = "PUBLISHED";
    d.publishedAgentId = result.agentId;
    d.updatedAt = at;
    await store.drafts.put(d);
    await store.audit.append({ type: "agentify.imported", actorUid: uid, subjectId: result.agentId!, detail: { draftId: d.id, manifestUrl: fresh!.manifestUrl, networkUrl: primary.peerUrl, classification: result.classification }, at });
    return result.agent!;
  }

  const disabledSources = async () => new Set((await store.sources.list()).filter((x) => !x.enabled).map((x) => x.id));

  return {
    /**
     * LifeMission → imported external agent. AgentMarket lookup → verification freshness/status →
     * load the ORIGINAL manifest/network (never a stored copy) → revalidate if it changed or the
     * verification is stale → AgentPass decision + consent requirement. Returns the execution plan
     * an OAW runtime uses to invoke the network from its original URL.
     */
    async executionPlan(uid: string, agentId: string, capabilityId?: string): Promise<OawExecutionPlan> {
      const agent = await store.agents.get(agentId);
      if (!agent || agent.status !== "PUBLISHED") throw new HttpError(404, "NOT_FOUND", "Agent not found.");
      if (agent.execution && !agent.execution.supported) {
        throw new HttpError(409, "EXECUTION_UNSUPPORTED", `Execution adapter not supported (${agent.execution.protocol}): ${agent.execution.reason}`);
      }
      if (agent.type !== "open-agentic-web" || !agent.oaw) throw new HttpError(400, "NOT_EXTERNAL", "Only imported Open Agentic Web agents have an external execution plan.");
      const rec = agent.oaw;
      const at = now();
      const disabled = await disabledSources();
      const plan = (a: RegistryAgent, o: { loadable: boolean; reason: string; revalidated: boolean; changed: boolean; res: PeerResolution | null }): OawExecutionPlan => ({
        agentId,
        name: a.name,
        executionSource: "original-url",
        manifestUrl: a.oaw!.manifestUrl,
        networkUrl: a.oaw!.networkUrl,
        definitionUrl: o.res?.definitionUrl ?? a.oaw!.definitionUrl,
        networkName: a.oaw!.networkName,
        frontMan: o.res?.frontMan ?? a.oaw!.frontMan,
        loadable: o.loadable,
        runtimeUrl: a.oaw!.providerWebsite,
        verificationStatus: a.verificationStatus,
        freshness: { lastVerifiedAt: a.oaw!.lastVerifiedAt, revalidated: o.revalidated, changed: o.changed, reason: o.reason },
        errors: o.res?.errors ?? [],
        agentPass: capabilityId ? (o.loadable ? evaluateCapability(a, { capabilityId }) : { ...evaluateCapability(a, { capabilityId }), decision: "denied", reasons: [o.reason] }) : null,
        consent: { required: true, origin: new URL(a.oaw!.networkUrl).origin },
      });

      // Removed from its source or source disabled: kept for history, never selected for execution.
      const live = hasLivePath(agent, disabled);
      if (!live.ok) return plan(agent, { loadable: false, reason: live.reason, revalidated: false, changed: false, res: null });

      // Always load the ORIGINAL network; hashes only detect change against the registry record.
      const res = await resolvePeerNetwork(rec.networkUrl, discoverOpts());
      const reachable = !!res.manifestSha256 && !!res.definitionSha256;
      const changed = reachable && (res.manifestSha256 !== rec.provenance.manifestSha256 || res.definitionSha256 !== rec.provenance.definitionSha256);
      const stale = Date.parse(at) - Date.parse(rec.lastVerifiedAt) > (deps.verificationTtlMs ?? 24 * 3600_000);
      let revalidated = false;
      let reason: string;
      const revoke = async (why: string) => {
        await store.agents.patch(agentId, {
          verificationStatus: "FAILED",
          availability: availabilityFromLoad(res, at),
          capabilities: agent.capabilities.map((c) => ({ ...c, executable: false })),
          oaw: { ...rec, runtime: { ...rec.runtime, executable: false, reasons: [why, ...res.errors] }, networkLoad: { ok: res.ok, detail: why, errors: res.errors, testedAt: at }, lastVerifiedAt: at },
          updatedAt: at,
        });
        const v = agent.verificationId ? await store.verifications.get(agent.verificationId) : null;
        if (v) await store.verifications.put({ ...v, status: "FAILED", updatedAt: at });
      };

      if (!reachable) {
        reason = "The original network could not be loaded; nothing was invoked.";
        await store.agents.patch(agentId, { availability: availabilityFromLoad(res, at), oaw: { ...rec, networkLoad: { ok: false, detail: reason, errors: res.errors, testedAt: at } }, updatedAt: at });
      } else if (changed || stale) {
        revalidated = true;
        // Full revalidation through the shared registry pipeline (same as Agentify import and source sync).
        const fresh = await discoverExistingAgenticSite(rec.manifestUrl, "", discoverOpts());
        const n = fresh?.networks.find((x) => x.name === rec.networkName && x.frontMan === rec.frontMan);
        if (!fresh || !n) {
          reason = "The remote site no longer publishes this network; its verification was revoked.";
          await revoke(reason);
        } else {
          const r = await upsertExternalAgent(store, { site: fresh, network: n, load: res, ingestion: { kind: "revalidate", sourceId: null, sourceType: null, sourceUrl: null }, actorUid: uid }, at);
          if (r.classification === "INVALID" || !res.ok) {
            reason = changed ? "The remote agent changed and no longer validates; its verification was revoked." : "Revalidation failed; its verification was revoked.";
            if (r.classification !== "INVALID") await revoke(reason);
          } else {
            reason = changed ? "The remote agent changed since import; it was revalidated from its original URLs." : "Verification was older than the freshness window; it was revalidated.";
          }
        }
      } else if (res.ok) {
        reason = "Unchanged since the last verification; loaded from the original URL.";
        await store.agents.patch(agentId, {
          availability: availabilityFromLoad(res, at),
          oaw: { ...rec, lastVerifiedAt: at, networkLoad: { ok: true, detail: `Loads like a peer from its original URL: ${res.network} → ${res.frontMan}`, errors: [], testedAt: at } },
          ...(agent.provenance ? { provenance: { ...agent.provenance, lastVerifiedAt: at } } : {}),
          updatedAt: at,
        });
      } else {
        reason = "The original network failed validation; its verification was revoked.";
        await revoke(reason);
      }
      const updated = (await store.agents.get(agentId))!;
      await store.audit.append({ type: "agent.execution-plan", actorUid: uid, subjectId: agentId, detail: { networkUrl: rec.networkUrl, ok: res.ok, changed, revalidated, verificationStatus: updated.verificationStatus }, at });
      return plan(updated, { loadable: res.ok && isDiscoverable(updated, disabled).ok, reason, revalidated, changed, res });
    },

    /** Withdraws this user's Agentify import path. The record stays; other paths keep it listed. */
    async withdrawImport(uid: string, agentId: string) {
      const agent = await store.agents.get(agentId);
      if (!agent || agent.source !== "external") throw new HttpError(404, "NOT_FOUND", "Agent not found.");
      const path = (agent.registrySources ?? []).find((p) => p.type === "agentify-import" && p.status === "active");
      if (!path || path.addedBy !== uid) throw new HttpError(403, "FORBIDDEN", "Only the account that imported this agent through Agentify can withdraw that import.");
      const at = now();
      const updated = await removePath(store, agent, { type: "agentify-import", sourceId: null }, at, "Its Agentify import was withdrawn and no source lists it.");
      await store.audit.append({ type: "agent.registry.path-removed", actorUid: uid, subjectId: agentId, detail: { path: "agentify-import" }, at });
      return updated;
    },

    async analyze(
      input: { uid: string; url: string; businessDescription?: string; demo?: boolean },
      onStage: (s: AnalyzeStage) => void = () => {},
    ): Promise<AgentifyDraft> {
      const description = String(input.businessDescription ?? "").slice(0, 1000);
      let website: WebsiteEvidence;
      let html: string;
      let extras: { html: string; path: string; url: string }[] = [];

      onStage("VERIFYING_WEBSITE");
      if (input.demo) {
        html = DEMO_HTML;
        website = {
          inputUrl: DEMO_URL, normalizedUrl: DEMO_URL, finalUrl: DEMO_URL, reachable: false, https: true, httpStatus: 0, redirects: [],
          title: "", description: "",
          evidence: { fetched: false, contentType: "text/html", bytes: DEMO_HTML.length, pagesAnalyzed: ["/ (bundled demo fixture)"], fetchedAt: now() },
        };
      } else {
        normalizeUrl(input.url, deps.fetchOptions?.allowedPorts); // fast, specific errors before any network I/O
        const site = await fetchSite(input.url);
        ({ website, html } = site);
        extras = site.extraHtml;

        // Existing agentic site? Its own published artifacts always win over generation.
        onStage("PROBING_AGENTIC_ARTIFACTS");
        const existing = await discoverExistingAgenticSite(website.finalUrl, html, discoverOpts(), [website.normalizedUrl]);
        if (existing) {
          const page = extractPage(html, website.finalUrl, new URL(website.finalUrl).pathname).page;
          page.publishesAgentManifest = true;
          website.title = page.pageTitle;
          website.description = page.description;
          onStage("VALIDATING_NETWORK");
          const draft = await existingDraft(newDraft(input.uid, false, description, website, page), existing);
          if (draft.status === "VALIDATED") draft.checks.networkLoad = (await peerLoad(existing)).result;
          await store.drafts.put(draft);
          await store.audit.append({
            type: "agentify.existing-agentic-site",
            actorUid: input.uid,
            subjectId: draft.id,
            detail: { url: website.finalUrl, manifestUrl: existing.manifestUrl, networks: existing.networks.map((n) => n.name), valid: draft.status === "VALIDATED" },
            at: now(),
          });
          return draft;
        }
      }

      onStage("ANALYZING_WEBSITE");
      const home = extractPage(html, website.finalUrl, new URL(website.finalUrl).pathname).page;
      const page = mergePages(home, extras.map((e) => extractPage(e.html, e.url, e.path).page));
      page.publishesAgentManifest = false;
      website.title = page.pageTitle;
      website.description = page.description;

      onStage("DISCOVERING_CAPABILITIES");
      const capabilities = discoverCapabilities(page, description);
      if (!capabilities.length) throw new AgentifyError("NO_CAPABILITIES");

      const draft = newDraft(input.uid, !!input.demo, description, website, page);
      draft.resultType = "non-agentic-site";
      draft.capabilities = capabilities;

      onStage("GENERATING_AGENT");
      await generateAndValidate(draft, onStage);
      await store.drafts.put(draft);
      await store.audit.append({ type: "agentify.analyzed", actorUid: input.uid, subjectId: draft.id, detail: { url: website.finalUrl, demo: draft.demo, capabilities: capabilities.map((c) => c.id) }, at: now() });
      return draft;
    },

    async get(uid: string, id: string) {
      return ownedDraft(uid, id);
    },

    /**
     * Review edits. Users may accept/remove detected capabilities and edit descriptions.
     * They cannot add capabilities, change modes, or mark anything executable/verified.
     */
    async update(uid: string, id: string, patch: { capabilities?: { id: string; accepted?: boolean; description?: string }[]; reviewed?: boolean; pricing?: unknown }) {
      const d = await ownedDraft(uid, id);
      if (patch.pricing !== undefined) {
        if (isExisting(d)) throw new HttpError(422, "EXISTING_AGENT_READ_ONLY", "Pricing for an imported agent is the publisher's; it is shown as not published.");
        const pricing: AgentPricing | null = parseOwnerPricing(patch.pricing);
        if (!pricing) throw new HttpError(422, "INVALID_PRICING", "Choose free, quote required, or a price above 0 with a 3-letter currency (and month/year for subscriptions).");
        d.pricing = pricing;
      }
      if (isExisting(d) && patch.capabilities?.length) {
        throw new HttpError(422, "EXISTING_AGENT_READ_ONLY", "This site publishes its own agent. Its capabilities come from its manifest and cannot be edited here.");
      }
      let changed = false;
      for (const p of patch.capabilities ?? []) {
        const cap = d.capabilities.find((c) => c.id === p.id);
        if (!cap) continue;
        if (typeof p.accepted === "boolean" && p.accepted !== cap.accepted) {
          cap.accepted = p.accepted;
          changed = true;
        }
        if (typeof p.description === "string") {
          const desc = p.description.replace(/\s+/g, " ").trim().slice(0, 300);
          if (desc && desc !== cap.description) {
            cap.description = desc;
            changed = true;
          }
        }
      }
      if (changed) {
        d.reviewedAt = null;
        await generateAndValidate(d);
      }
      if (patch.reviewed === true && !changed) {
        if (!d.capabilities.some((c) => c.accepted)) throw new HttpError(422, "NO_CAPABILITIES", "Accept at least one capability first.");
        d.reviewedAt = now();
        d.checks = { ...d.checks, reviewed: check("pass", "Reviewed by you") };
      }
      if (patch.reviewed === false) {
        d.reviewedAt = null;
        d.checks = { ...d.checks, reviewed: check("pending", isExisting(d) ? "Review the site's published agent" : "Review and confirm the capabilities") };
      }
      d.updatedAt = now();
      await store.drafts.put(d);
      return d;
    },

    /** Loads the generated network the way a peer runtime would (spec §3.2). */
    async test(uid: string, id: string) {
      const d = await ownedDraft(uid, id);
      if (isExisting(d)) {
        d.checks = { ...d.checks, networkLoad: (await peerLoad(d.existing!)).result };
        d.updatedAt = now();
        await store.drafts.put(d);
        return d;
      }
      if (!d.artifacts || !d.definition?.network.url) throw new HttpError(409, "NOT_GENERATED", "Generate the agent first.");
      const artifacts = d.artifacts;
      const result = simulatePeerLoad(d.definition.network.url, (file) => serveArtifact(artifacts, file));
      d.checks = {
        ...d.checks,
        networkLoad: result.ok ? check("pass", "Loads like a peer: manifest → exact network → validated") : check("fail", "Peer load failed", result.errors),
      };
      d.updatedAt = now();
      await store.drafts.put(d);
      return d;
    },

    async publish(uid: string, id: string): Promise<RegistryAgent> {
      const d = await ownedDraft(uid, id);
      const fail = (msg: string) => {
        throw new HttpError(422, "VALIDATION_FAILED", msg);
      };
      if (d.demo) fail("Demo-mode drafts cannot be published.");
      if (!d.website.reachable || !d.website.evidence.fetched) fail("Website could not be verified.");
      if (isExisting(d)) return importExisting(uid, d);
      // Never publish a generated companion for a site that publishes its own agent (re-probed now,
      // so drafts created before this check — or before the site was agentified — are caught too).
      const live = await discoverExistingAgenticSite(d.website.finalUrl, "", discoverOpts(), [d.website.normalizedUrl]);
      if (live) {
        throw new HttpError(409, "EXISTING_AGENTIC_SITE", `This website already publishes its own agent (${live.brand}). Analyze it again to import it instead of generating a companion.`);
      }
      if (!d.artifacts || !d.definition) fail("Agent artifacts have not been generated.");
      // Re-validate server-side at publish time; never trust stored or client-reported state.
      const v = validateArtifacts(d.artifacts!);
      if (!v.networkValid || !v.manifestValid) fail("Open Agentic Web artifacts failed validation.");
      const accepted = d.capabilities.filter((c) => c.accepted);
      if (!accepted.length) fail("Accept at least one capability.");
      if (!d.reviewedAt) fail("Review and confirm the capabilities before publishing.");
      if (!d.pricing || d.pricing.type === "unspecified") fail("Set the listing's pricing before publishing.");
      const verification = d.verificationId ? await store.verifications.get(d.verificationId) : null;
      if (!verification || verification.status === "FAILED") fail("AgentPass verification record is missing or failed.");

      const agentId = d.definition!.agent.id;
      const existing = await store.agents.get(agentId);
      if (existing && existing.ownerUid !== uid) {
        throw new HttpError(409, "ALREADY_PUBLISHED", "An agent for this website was already published by another account.");
      }
      const at = now();
      const network = d.definition!.network;
      const agent: RegistryAgent = {
        id: agentId,
        ownerUid: uid,
        businessId: null,
        draftId: d.id,
        name: d.definition!.agent.name,
        description: (d.artifacts!.manifest.networks as { description: string }[])[0].description,
        providerName: d.definition!.agent.provider.name,
        sourceWebsite: d.definition!.agent.provider.website,
        type: "agentified",
        source: "lifemission",
        sourceStatus: "active",
        availability:
          d.checks.networkLoad?.state === "pass"
            ? { status: "available", checkedAt: at, checkType: "oaw-network-load", networkLoadPassed: true, websiteReachable: d.website.reachable, reason: "Generated network passed the peer load test." }
            : { status: "unknown", checkedAt: null, checkType: "none", networkLoadPassed: null, websiteReachable: d.website.reachable, reason: "No network-load test has run." },
        pricing: d.pricing!,
        integrationLevel: d.integrationLevel,
        capabilities: accepted.map((c) => ({ ...c, readiness: c.executable ? "executable" : "validated" })),
        capabilityIds: accepted.map((c) => c.id),
        manifestUrl: network.url!.replace(/[^/]+$/, "agent-manifest.json"),
        networkUrl: network.url!,
        status: "PUBLISHED",
        verificationStatus: verification!.status,
        verificationId: verification!.id,
        verification: d.definition!.verification,
        executionReadiness: { executable: accepted.filter((c) => c.executable).length, total: accepted.length },
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
        publishedAt: at,
      };
      // Artifacts are stored alongside so /oaw/:agentId/* can serve them publicly.
      await store.agents.put({ ...agent, artifacts: d.artifacts } as RegistryAgent);
      d.status = "PUBLISHED";
      d.publishedAgentId = agentId;
      d.updatedAt = at;
      await store.drafts.put(d);
      await store.audit.append({ type: "agentify.published", actorUid: uid, subjectId: agentId, detail: { draftId: d.id, capabilities: agent.capabilityIds, verificationId: verification!.id }, at });
      return agent;
    },
  };
}

export type AgentifyService = ReturnType<typeof createAgentifyService>;
