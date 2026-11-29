import type { AgentifyDraft, RegistryAgent, VerificationStatus } from "../../shared/agentify";
import type { AgentSource } from "../../shared/sources";

export interface VerificationRecord {
  id: string;
  draftId: string;
  agentId: string;
  ownerUid: string;
  status: VerificationStatus;
  websiteReachable: boolean;
  https: boolean;
  finalUrl: string;
  httpStatus: number;
  contentSha256: string;
  manifestValid: boolean;
  networkValid: boolean;
  networkErrors: string[];
  manifestErrors: string[];
  /** Not implemented in the MVP; always false. */
  domainOwnershipVerified: boolean;
  /** No executable integration exists for Agentify companions; always false. */
  executionVerified: boolean;
  validator: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvent {
  type: string;
  actorUid: string;
  subjectId: string;
  detail: Record<string, unknown>;
  at: string;
}

/** Repository boundary: Firestore in production, memory in tests (guide §10.3 rule 12). */
export interface Store {
  drafts: {
    get(id: string): Promise<AgentifyDraft | null>;
    put(draft: AgentifyDraft): Promise<void>;
  };
  agents: {
    get(id: string): Promise<RegistryAgent | null>;
    put(agent: RegistryAgent): Promise<void>;
    listPublished(limit: number): Promise<RegistryAgent[]>;
    findPublishedByCapability(capabilityId: string, limit: number): Promise<RegistryAgent[]>;
    findByOwner(uid: string): Promise<RegistryAgent[]>;
    /** Agents with a membership for this source (registrySourceIds array-contains; single-field index). */
    findBySource(sourceId: string): Promise<RegistryAgent[]>;
    /** Every record with this manifest URL (single-field index); used to find identity duplicates. */
    findByManifestUrl(manifestUrl: string): Promise<RegistryAgent[]>;
    /** All registry records (migration/reconciliation only). */
    listAll(limit: number): Promise<RegistryAgent[]>;
    /** Moves a duplicate to agentArchive/{id} (with mergedInto) and removes it from agents. */
    archive(agent: RegistryAgent, mergedInto: string, at: string): Promise<void>;
    /** Non-destructive partial update (merge). Used for UNCHANGED/REMOVED sync results. */
    patch(id: string, fields: Partial<RegistryAgent>): Promise<void>;
  };
  sources: {
    get(id: string): Promise<AgentSource | null>;
    put(source: AgentSource): Promise<void>;
    list(): Promise<AgentSource[]>;
  };
  verifications: {
    get(id: string): Promise<VerificationRecord | null>;
    put(record: VerificationRecord): Promise<void>;
  };
  audit: {
    append(event: AuditEvent): Promise<void>;
  };
}
