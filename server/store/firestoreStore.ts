import type { Firestore } from "firebase-admin/firestore";
import type { AgentActivityEvent, AgentifyDraft, RegistryAgent } from "../../shared/agentify";
import type { AgentSource } from "../../shared/sources";
import type { Mission } from "../../shared/missions";
import type { AgentObservation, Store, VerificationRecord } from "./types";

/**
 * Firestore-backed Store (Admin SDK, server only).
 * Collections: agentifyJobs, agents, verifications, auditEvents, agentSources, agentArchive, agentActivity, missions.
 * Indexes used: see firestore.indexes.json
 *  - agents: status ASC, publishedAt DESC         (listPublished)
 *  - agents: capabilityIds CONTAINS, status ASC   (findPublishedByCapability)
 */
export function createFirestoreStore(db: Firestore): Store {
  const drafts = db.collection("agentifyJobs");
  const agents = db.collection("agents");
  const verifications = db.collection("verifications");
  const audit = db.collection("auditEvents");
  const sources = db.collection("agentSources");
  const archive = db.collection("agentArchive");
  const activity = db.collection("agentActivity");
  const missions = db.collection("missions");
  const observations = db.collection("agentObservations");

  return {
    drafts: {
      get: async (id) => {
        const s = await drafts.doc(id).get();
        return s.exists ? (s.data() as AgentifyDraft) : null;
      },
      put: async (d) => void (await drafts.doc(d.id).set(d)),
    },
    agents: {
      get: async (id) => {
        const s = await agents.doc(id).get();
        return s.exists ? (s.data() as RegistryAgent) : null;
      },
      put: async (a) => void (await agents.doc(a.id).set(a)),
      listPublished: async (limit) =>
        (await agents.where("status", "==", "PUBLISHED").orderBy("publishedAt", "desc").limit(limit).get()).docs.map(
          (d) => d.data() as RegistryAgent,
        ),
      findPublishedByCapability: async (cap, limit) =>
        (await agents.where("capabilityIds", "array-contains", cap).where("status", "==", "PUBLISHED").limit(limit).get()).docs.map(
          (d) => d.data() as RegistryAgent,
        ),
      findByOwner: async (uid) => (await agents.where("ownerUid", "==", uid).get()).docs.map((d) => d.data() as RegistryAgent),
      findBySource: async (id) => (await agents.where("registrySourceIds", "array-contains", id).get()).docs.map((d) => d.data() as RegistryAgent),
      findByManifestUrl: async (u) => (await agents.where("manifestUrl", "==", u).get()).docs.map((d) => d.data() as RegistryAgent),
      listAll: async (limit) => (await agents.limit(limit).get()).docs.map((d) => d.data() as RegistryAgent),
      archive: async (a, mergedInto, at) => {
        const batch = db.batch();
        batch.set(archive.doc(a.id), { ...a, mergedInto, archivedAt: at });
        batch.delete(agents.doc(a.id));
        await batch.commit();
      },
      patch: async (id, fields) => void (await agents.doc(id).set(fields, { merge: true })),
    },
    sources: {
      get: async (id) => {
        const s = await sources.doc(id).get();
        return s.exists ? (s.data() as AgentSource) : null;
      },
      put: async (src) => void (await sources.doc(src.id).set(src)),
      list: async () => (await sources.orderBy("createdAt").limit(200).get()).docs.map((d) => d.data() as AgentSource),
    },
    verifications: {
      get: async (id) => {
        const s = await verifications.doc(id).get();
        return s.exists ? (s.data() as VerificationRecord) : null;
      },
      put: async (r) => void (await verifications.doc(r.id).set(r)),
    },
    audit: { append: async (e) => void (await audit.add(e)) },
    missions: {
      get: async (id) => {
        const s = await missions.doc(id).get();
        return s.exists ? (s.data() as Mission) : null;
      },
      put: async (m) => void (await missions.doc(m.id).set(m)),
      // Equality-only query (automatic single-field index); ordering is done here.
      listForUser: async (uid, limit) =>
        (await missions.where("ownerUid", "==", uid).limit(200).get()).docs.map((d) => d.data() as Mission).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit),
    },
    observations: {
      listAll: async () => (await observations.limit(2000).get()).docs.map((d) => d.data() as AgentObservation),
      recordCredentialGate: async (agentId, at) => {
        const ref = observations.doc(agentId);
        await db.runTransaction(async (tx) => {
          const cur = ((await tx.get(ref)).data() as AgentObservation | undefined) ?? { agentId, credentialGate: null };
          tx.set(ref, { agentId, credentialGate: { firstObservedAt: cur.credentialGate?.firstObservedAt ?? at, lastObservedAt: at, count: (cur.credentialGate?.count ?? 0) + 1 } });
        });
      },
    },
    activity: {
      append: async (e) => void (await activity.doc(e.id).set(e)),
      // Equality-only queries (automatic single-field indexes); ordering is done here.
      listForUser: async (uid, limit) =>
        (await activity.where("actorUid", "==", uid).limit(500).get()).docs.map((d) => d.data() as AgentActivityEvent).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit),
      listForExecution: async (id) => (await activity.where("executionId", "==", id).get()).docs.map((d) => d.data() as AgentActivityEvent).sort((a, b) => a.at.localeCompare(b.at)),
    },
  };
}
