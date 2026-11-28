import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../app/providers/AuthProvider";

export function LoginPage() {
  const { user, configured, signInWithEmail, signUpWithEmail, signInWithGoogle, signOut } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      navigate("/mission");
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Firebase:\s*/, "") : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  if (!configured) {
    return (
      <section className="card" style={{ maxWidth: 520 }}>
        <h3>Firebase is not configured</h3>
        <p className="muted">
          Add the <code>VITE_FIREBASE_*</code> values to <code>.env.local</code> (see <code>.env.example</code>) and restart
          the dev server. The demo remains fully usable without signing in.
        </p>
      </section>
    );
  }

  if (user) {
    return (
      <section className="card" style={{ maxWidth: 520 }}>
        <h3>Signed in</h3>
        <p className="muted">{user.email ?? user.uid}</p>
        <button type="button" className="btn" onClick={() => signOut()}>
          Sign out
        </button>
      </section>
    );
  }

  return (
    <section className="card" style={{ maxWidth: 520 }}>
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
          <button type="submit" className="btn primary" disabled={busy}>
            Sign in
          </button>
          <button type="button" className="btn" disabled={busy || !email || password.length < 6} onClick={() => run(() => signUpWithEmail(email, password))}>
            Create account
          </button>
          <button type="button" className="btn dark" disabled={busy} onClick={() => run(signInWithGoogle)}>
            Continue with Google
          </button>
        </div>
      </form>
    </section>
  );
}
