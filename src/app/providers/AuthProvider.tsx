import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  type User,
} from "firebase/auth";
import { auth, isFirebaseConfigured } from "../../services/firebase/config";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  /** True after the user explicitly signed out (until they sign in again). */
  signedOut: boolean;
  configured: boolean;
  signInWithEmail(email: string, password: string): Promise<void>;
  signUpWithEmail(email: string, password: string): Promise<void>;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
  /** Firebase ID token to send as a bearer token to the backend. */
  getIdToken(): Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function requireAuth() {
  if (!auth) throw new Error("Firebase is not configured. Add VITE_FIREBASE_* values to .env.local.");
  return auth;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(isFirebaseConfigured);
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (u) setSignedOut(false);
      setLoading(false);
    });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      signedOut,
      configured: isFirebaseConfigured,
      async signInWithEmail(email, password) {
        await signInWithEmailAndPassword(requireAuth(), email, password);
      },
      async signUpWithEmail(email, password) {
        await createUserWithEmailAndPassword(requireAuth(), email, password);
      },
      async signInWithGoogle() {
        await signInWithPopup(requireAuth(), new GoogleAuthProvider());
      },
      async signOut() {
        setSignedOut(true);
        try {
          await fbSignOut(requireAuth());
        } catch (e) {
          setSignedOut(false);
          throw e;
        }
      },
      async getIdToken() {
        return auth?.currentUser ? auth.currentUser.getIdToken() : null;
      },
    }),
    [user, loading, signedOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Name to show for a user: profile name (e.g. from Google), else the email's local part. */
export function displayName(user: Pick<User, "displayName" | "email">): string {
  const name = user.displayName?.trim();
  if (name) return name;
  return user.email?.split("@")[0] ?? "Signed in";
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
