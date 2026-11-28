import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./providers/AuthProvider";
import type { LoginLocationState } from "../features/auth/LoginPage";

/**
 * Client-side route gate: nothing but /login renders until Firebase reports a
 * signed-in user. This is a UX gate only — protecting real data still needs
 * backend ID-token verification and Firestore rules (guide §7.1–7.2).
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, signedOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="authwrap" role="status">
        <p className="muted">Loading…</p>
      </div>
    );
  }
  if (!user) {
    // After an explicit sign-out, land on a clean login page (next sign-in goes to Home).
    const state: LoginLocationState = signedOut ? { signedOut: true } : { from: location.pathname + location.search };
    return <Navigate to="/login" replace state={state} />;
  }
  return <>{children}</>;
}
