import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { createApp } from "./app";
import { createFirestoreStore } from "./store/firestoreStore";
import { createLlmFromEnv } from "./planner/llm";

/**
 * Local/server entry point. Credentials come from Application Default Credentials
 * (GOOGLE_APPLICATION_CREDENTIALS or `gcloud auth application-default login`);
 * nothing secret is read from the browser bundle.
 */
const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || "lifemissionos";
const port = Number(process.env.PORT || 8787);
const publicBaseUrl = process.env.PUBLIC_BASE_URL || "http://localhost:5173";

const firebase = initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(firebase);
db.settings({ ignoreUndefinedProperties: true });
const auth = getAuth(firebase);

// Mission planner LLM: provider/model from server env only (never logged, never sent to the browser).
const llm = createLlmFromEnv();

const app = createApp({
  llm,
  store: createFirestoreStore(db),
  verifyToken: async (token) => ({ uid: (await auth.verifyIdToken(token, true)).uid }),
  publicBaseUrl,
});

app.listen(port, () => {
  console.log(`[lifemission-api] listening on http://localhost:${port} (project ${projectId}, public base ${publicBaseUrl})`);
  console.log(llm ? `[lifemission-api] mission planner LLM: ${llm.provider} · ${llm.model}` : "[lifemission-api] mission planner LLM: not configured (set ANTHROPIC_API_KEY or OPENAI_API_KEY)");
});
