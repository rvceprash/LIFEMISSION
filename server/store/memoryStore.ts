import type { RegistryAgent } from "../../shared/agentify";
import type { AuditEvent, Store, VerificationRecord } from "./types";
import type { AgentifyDraft } from "../../shared/agentify";
import type { AgentSource } from "../../shared/sources";

/** Firestore set({merge:true}) semantics: nested plain objects merge, everything else replaces. */
function merge<T extends Record<string, unknown>>(target: T, patch: Record<string, unknown>): T {
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const cur = out[k];
    out[k] = v && typeof v === "object" && !Array.isArray(v) && cur && typeof cur === "object" && !Array.isArray(cur) ? merge(cur as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return out as T;
}

const clone = <T>(v: T): T => structuredClone(v);

/** In-memory Store with the same query semantics as the Firestore implementation. */
export function createMemoryStore(): Store & { auditLog: AuditEvent[]; archived: Map<string, RegistryAgent & { mergedInto: string; archivedAt: string }> } {
  const drafts = new Map<string, AgentifyDraft>();
  const agents = new Map<string, RegistryAgent>();
  const verifications = new Map<string, VerificationRecord>();
  const sources = new Map<string, AgentSource>();
  const archive = new Map<string, RegistryAgent & { mergedInto: string; archivedAt: string }>();
  const auditLog: AuditEvent[] = [];
  const published = () =>
    [...agents.values()].filter((a) => a.status === "PUBLISHED").sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  return {
    auditLog,
    archived: archive,
    drafts: {
      get: async (id) => (drafts.has(id) ? clone(drafts.get(id)!) : null),
      put: async (d) => void drafts.set(d.id, clone(d)),
    },
    agents: {
      get: async (id) => (agents.has(id) ? clone(agents.get(id)!) : null),
      put: async (a) => void agents.set(a.id, clone(a)),
      listPublished: async (limit) => published().slice(0, limit).map(clone),
      findPublishedByCapability: async (cap, limit) => published().filter((a) => a.capabilityIds.includes(cap)).slice(0, limit).map(clone),
      findByOwner: async (uid) => [...agents.values()].filter((a) => a.ownerUid === uid).map(clone),
      findBySource: async (id) => [...agents.values()].filter((a) => a.registrySourceIds?.includes(id)).map(clone),
      findByManifestUrl: async (u) => [...agents.values()].filter((a) => a.manifestUrl === u).map(clone),
      listAll: async (limit) => [...agents.values()].slice(0, limit).map(clone),
      archive: async (a, mergedInto, at) => {
        archive.set(a.id, clone({ ...a, mergedInto, archivedAt: at }));
        agents.delete(a.id);
      },
      patch: async (id, fields) => {
        const cur = agents.get(id);
        if (cur) agents.set(id, clone(merge(cur as unknown as Record<string, unknown>, fields as Record<string, unknown>) as unknown as typeof cur));
      },
    },
    sources: {
      get: async (id) => (sources.has(id) ? clone(sources.get(id)!) : null),
      put: async (src) => void sources.set(src.id, clone(src)),
      list: async () => [...sources.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(clone),
    },
    verifications: {
      get: async (id) => (verifications.has(id) ? clone(verifications.get(id)!) : null),
      put: async (r) => void verifications.set(r.id, clone(r)),
    },
    audit: { append: async (e) => void auditLog.push(clone(e)) },
  };
}
