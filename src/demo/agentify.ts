/**
 * DEMO heuristic "analysis" for Agentify. No website is fetched; capabilities
 * are derived from the owner's own description. The real analysis belongs on
 * the backend (POST /api/agentify/analyze).
 */
import type { Agent, CapabilityMaturity } from "../types/agent";

export interface ProposedCapability {
  id: string;
  maturity: CapabilityMaturity;
  requiresApproval: boolean;
}

export interface AgentifyAnalysis {
  businessName: string;
  slug: string;
  capabilities: ProposedCapability[];
}

const TRANSACTION = /\b(order|buy|purchase|pay|book|checkout|reserve)\b/;
const ACTION = /\b(request|schedule|submit|contact|quote|cancel)\b/;
const FILLER = new Set(["a", "an", "the", "check", "view", "browse", "place", "request", "get", "see", "custom", "store"]);

export function businessNameFromUrl(url: string): string {
  let host = url.trim();
  try {
    host = new URL(/^https?:\/\//.test(host) ? host : `https://${host}`).hostname;
  } catch {
    /* use raw input */
  }
  const base = host.replace(/^www\./, "").split(".")[0] || "business";
  // "bluegrassbakery" → "Bluegrass Bakery" for common suffixes; otherwise title-case.
  const spaced = base.replace(/(bakery|cafe|shop|store|salon|clinic|studio)$/i, " $1").replace(/[-_]+/g, " ");
  return spaced.replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

export function analyzeBusiness(url: string, actions: string): AgentifyAnalysis {
  const businessName = businessNameFromUrl(url);
  const slug = businessName.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const seen = new Set<string>();
  const capabilities: ProposedCapability[] = [];

  for (const phrase of actions.split(/[,.;\n]|\band\b/).map((p) => p.trim().toLowerCase()).filter(Boolean)) {
    const noun = phrase.split(/\s+/).filter((w) => !FILLER.has(w)).pop();
    if (!noun) continue;
    const id = `${slug}.${noun.replace(/s$/, "").replace(/[^a-z0-9]/g, "")}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const maturity: CapabilityMaturity = TRANSACTION.test(phrase) ? "transaction" : ACTION.test(phrase) ? "action" : "read";
    capabilities.push({ id, maturity, requiresApproval: maturity === "transaction" });
  }
  return { businessName, slug, capabilities };
}

export function toManifest(a: AgentifyAnalysis) {
  return {
    name: `${a.businessName} Agent`,
    capabilities: a.capabilities.map((c) => c.id),
    approval: a.capabilities.filter((c) => c.requiresApproval).map((c) => c.id),
  };
}

export function toAgent(a: AgentifyAnalysis): Agent {
  const initials = a.businessName.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return {
    id: `agentified-${a.slug}`,
    name: a.businessName,
    initials,
    description: `Agentified business: ${a.capabilities.map((c) => c.id.split(".")[1]).join(", ")}`,
    category: "Local business",
    type: "agentified",
    providerName: a.businessName,
    capabilities: a.capabilities.map((c) => c.id),
    capabilityMaturity: Object.fromEntries(a.capabilities.map((c) => [c.id, c.maturity])),
    status: "draft",
    verificationStatus: "unverified",
    pricing: { model: "demo", amount: 0, currency: "USD" },
    isDemo: true,
  };
}
