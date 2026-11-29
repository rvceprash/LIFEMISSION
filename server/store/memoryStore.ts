import type { AgentActivityEvent, RegistryAgent } from "../../shared/agentify";
import type { AgentObservation, AuditEvent, Store, VerificationRecord } from "./types";
import type { AgentifyDraft } from "../../shared/agentify";
import type { AgentSource } from "../../shared/sources";
import type { Mission } from "../../shared/missions";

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
  const activity: AgentActivityEvent[] = [];
  const missions = new Map<string, Mission>();
  const observations = new Map<string, AgentObservation>();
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
    missions: {
      get: async (id) => (missions.has(id) ? clone(missions.get(id)!) : null),
      put: async (m) => void missions.set(m.id, clone(m)),
      listForUser: async (uid, limit) => [...missions.values()].filter((m) => m.ownerUid === uid).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(clone),
    },
    observations: {
      listAll: async () => [...observations.values()].map(clone),
      recordCredentialGate: async (agentId, at) => {
        const o = observations.get(agentId) ?? { agentId, credentialGate: null };
        o.credentialGate = { firstObservedAt: o.credentialGate?.firstObservedAt ?? at, lastObservedAt: at, count: (o.credentialGate?.count ?? 0) + 1 };
        observations.set(agentId, o);
      },
    },
    activity: {
      append: async (e) => void activity.push(clone(e)),
      listForUser: async (uid, limit) => activity.filter((e) => e.actorUid === uid).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit).map(clone),
      listForExecution: async (id) => activity.filter((e) => e.executionId === id).map(clone),
    },
  };
}
