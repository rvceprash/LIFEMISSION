import type { AgentPricing } from "./agentify";

/**
 * AgentMarket external agent sources (`agentSources/{sourceId}`).
 * Only "oaw-manifest" has an adapter; the others are reserved so catalog sources can be
 * added later without changing the registry model.
 */
export type AgentSourceKind = "oaw-manifest" | "nanda-registry" | "oaw-catalog" | "catalog-api" | "custom-adapter";
export const SUPPORTED_SOURCE_KINDS: AgentSourceKind[] = ["oaw-manifest", "nanda-registry"];

/** "manual" today; "scheduled" can be added later without changing agents/{id}. */
export type SyncMode = "manual" | "scheduled";

/** UNSUPPORTED: understood but not importable (unsupported media type, personal entry, no resolvable artifact). */
export type SyncClassification = "NEW" | "CHANGED" | "UNCHANGED" | "REMOVED" | "INVALID" | "UNSUPPORTED";

export interface SyncAgentResult {
  agentId: string | null;
  externalIdentity: string;
  name: string;
  network: string;
  classification: SyncClassification;
  reason: string;
}

export interface SyncSummary {
  status: "success" | "partial" | "failed";
  startedAt: string;
  finishedAt: string;
  checked: number;
  new: number;
  changed: number;
  unchanged: number;
  removed: number;
  invalid: number;
  unsupported: number;
  /** Registry sources (NANDA): index entries read, agents resolved from them, and how many were compatible. */
  indexEntries: number | null;
  resolved: number | null;
  compatible: number | null;
  error: string | null;
  agents: SyncAgentResult[];
}

export interface AgentSource {
  id: string;
  name: string;
  description: string;
  sourceType: AgentSourceKind;
  sourceUrl: string;
  enabled: boolean;
  syncMode: SyncMode;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  lastSyncAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastSyncStatus: "never" | SyncSummary["status"];
  lastSyncError: string | null;
  discoveredAgentCount: number;
  importedAgentCount: number;
  invalidAgentCount: number;
  /** sha256 of the source document (e.g. the manifest) at the last sync. */
  sourceHash: string | null;
  /** Registry ids this source listed at its last successful sync (used to detect REMOVED). */
  agentIds: string[];
  lastSyncSummary: SyncSummary | null;
}

/** Server-side test of a candidate source; nothing is written. */
export interface SourceTestResult {
  reachable: boolean;
  sourceUrl: string;
  sourceType: AgentSourceKind;
  sourceHash: string | null;
  discovered: number;
  valid: number;
  invalid: number;
  duplicateOf: string | null;
  error: string | null;
  agents: { externalIdentity: string; agentId: string; name: string; network: string; frontMan: string; valid: boolean; available: boolean; errors: string[]; pricing: AgentPricing }[];
  /** NANDA registry sources: index-only counts (Test source does not resolve or import anything). */
  registry: NandaIndexStats | null;
}

export interface NandaIndexStats {
  indexEntries: number;
  totalReported: number | null;
  pages: number;
  enterpriseCatalogs: number;
  directAgentCards: number;
  otherSupported: number;
  personalEntries: number;
  unsupported: number;
  rateLimit: { limit: number | null; remaining: number | null; resetSeconds: number | null } | null;
}

/** Preview of normalized agents (resolves downstream discovery for the first entries; writes nothing). */
export interface SourcePreview {
  sourceType: AgentSourceKind;
  entriesExamined: number;
  entriesTotal: number;
  agents: PreviewAgent[];
}

export interface PreviewAgent {
  externalIdentity: string | null;
  agentId: string | null;
  name: string;
  protocols: string[];
  publisher: string | null;
  nandaIdentifier: string | null;
  cardUrl: string | null;
  status: "compatible" | "invalid" | "unsupported";
  available: boolean | null;
  executionSupported: boolean;
  reason: string;
}
