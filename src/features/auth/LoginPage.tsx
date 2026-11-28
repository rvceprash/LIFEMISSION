import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../../app/providers/AuthProvider";

export interface LoginLocationState {
  /** Page the user tried to open before being sent to sign in. */
  from?: string;
  signedOut?: boolean;
}

/** Standalone sign-in screen: the app's landing page until the user is authenticated. */
export function LoginPage() {
  const { user, loading, configured, signInWithEmail, signUpWithEmail, signInWithGoogle } = useAuth();
  const location = useLocation();
  const state = (location.state ?? {}) as LoginLocationState;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = "Sign in · LifeMission OS";
  }, []);

  // Redirect once Firebase reports the signed-in user (avoids racing the auth listener).
  if (user) return <Navigate to={state.from && state.from !== "/login" ? state.from : "/"} replace />;

  async function run(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Firebase:\s*/, "") : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="authwrap">
      <main className="authcard">
        <div className="authhead">
          <div className="logo">
            LifeMission <span>OS</span>
          </div>
          <div className="tag">Open agent economy platform</div>
        </div>
        <div className="authbody">
          <h1 className="title" style={{ fontSize: 24 }}>
            Sign in
          </h1>
          <p className="muted">Sign in to start missions, discover agents and manage your business agents.</p>

          {state.signedOut && (
            <p role="status" className="callout small">
              You have been signed out.
            </p>
          )}

          {!configured ? (
            <p role="alert" className="callout small">
              Sign-in is unavailable: Firebase is not configured. Add the <code>VITE_FIREBASE_*</code> values to{" "}
              <code>.env.local</code> (see <code>.env.example</code>) and restart the dev server.
            </p>
          ) : loading ? (
            <p className="muted">Checking your session…</p>
          ) : (
            <>
              <button
                type="button"
                className="btn primary"
                style={{ width: "100%", marginTop: 6 }}
                disabled={busy}
                onClick={() => run(signInWithGoogle)}
              >
                Continue with Google
              </button>
              <div className="authdivider">
                <span>or use email</span>
              </div>
              <form
                className="form"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  void run(() => signInWithEmail(email, password));
                }}
              >
                <label htmlFor="email">Email</label>
                <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                <label htmlFor="password">Password</label>
                <input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                {error && (
                  <p role="alert" className="small" style={{ color: "#a33" }}>
                    {error}
                  </p>
                )}
                <div className="actions" style={{ marginTop: 14, flexWrap: "wrap" }}>
                  <button type="submit" className="btn dark" disabled={busy}>
                    Sign in with email
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || !email || password.length < 6}
                    onClick={() => run(() => signUpWithEmail(email, password))}
                  >
                    Create account
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
