import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { createFirestoreStore } from "../store/firestoreStore";
import { deduplicateRegistry } from "../registry/externalAgents";

/**
 * Merges registry documents that share one canonical external identity into the deterministic
 * canonical document; duplicates are moved to agentArchive/{id} (with mergedInto), not destroyed.
 *   npm run registry:dedupe            # dry run: prints the plan, writes nothing
 *   npm run registry:dedupe -- --apply # performs the merge and records agent.registry.deduplicated
 */
const apply = process.argv.includes("--apply");
const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || "lifemissionos";
const db = getFirestore(initializeApp({ credential: applicationDefault(), projectId }));
db.settings({ ignoreUndefinedProperties: true });

const plan = await deduplicateRegistry(createFirestoreStore(db), new Date().toISOString(), "system:registry-dedupe", apply);
if (!plan.length) console.log("No duplicate external identities found.");
for (const p of plan) console.log(`${apply ? "MERGED" : "WOULD MERGE"} ${p.identity}\n  canonical: ${p.canonicalId}\n  records:   ${p.ids.join(", ")}`);
if (!apply && plan.length) console.log("\nDry run only. Re-run with -- --apply to merge.");
