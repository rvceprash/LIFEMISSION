import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

// ---- Fake Firebase Auth: the real AuthProvider/RequireAuth logic runs against it. ----
type FakeUser = { uid: string; displayName: string | null; email: string | null };
const fake = vi.hoisted(() => ({
  user: null as FakeUser | null,
  listeners: new Set<(u: FakeUser | null) => void>(),
  set(u: FakeUser | null) {
    this.user = u;
    this.listeners.forEach((l) => l(u));
  },
}));

vi.mock("../services/firebase/config", () => ({ isFirebaseConfigured: true, auth: {}, app: {} }));
vi.mock("firebase/auth", () => ({
  GoogleAuthProvider: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: FakeUser | null) => void) => {
    fake.listeners.add(cb);
    cb(fake.user);
    return () => fake.listeners.delete(cb);
  },
  signInWithPopup: async () => fake.set({ uid: "u1", displayName: "Ada Lovelace", email: "ada@example.com" }),
  signInWithEmailAndPassword: async () => fake.set({ uid: "u2", displayName: null, email: "grace@example.com" }),
  createUserWithEmailAndPassword: async () => fake.set({ uid: "u3", displayName: null, email: "new@example.com" }),
  signOut: async () => fake.set(null),
}));

import { App } from "./App";

const ADA: FakeUser = { uid: "u1", displayName: "Ada Lovelace", email: "ada@example.com" };

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

beforeEach(() => {
  fake.user = null;
  fake.listeners.clear();
});

describe("auth gate", () => {
  it.each(["/", "/mission", "/market", "/pass", "/agentify", "/business", "/activity", "/nope"])(
    "signed-out visit to %s shows only the login page",
    (path) => {
      renderAt(path);
      expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    },
  );

  it("returns to the requested page after Google sign-in", async () => {
    const user = userEvent.setup();
    renderAt("/market");
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByRole("heading", { level: 1, name: "AgentMarket" })).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
  });

  it("signing out from any page goes to the login page", async () => {
    fake.user = ADA;
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.click(screen.getByRole("button", { name: /Sign out/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByText("You have been signed out.")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();

    // Next sign-in lands on Home, not the page they signed out from.
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Platform Home" })).toBeInTheDocument();
  });

  it("signed-in users visiting /login are sent to Home", () => {
    fake.user = ADA;
    renderAt("/login");
    expect(screen.getByRole("heading", { level: 1, name: "Platform Home" })).toBeInTheDocument();
  });

  it("an external sign-out (e.g. token revoked) also returns to login", async () => {
    fake.user = ADA;
    renderAt("/pass");
    act(() => fake.set(null));
    expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
  });
});

describe("signed-in app", () => {
  beforeEach(() => {
    fake.user = ADA;
  });

  it.each([
    ["/", "Platform Home"],
    ["/mission", "LifeMission"],
    ["/market", "AgentMarket"],
    ["/pass", "AgentPass"],
    ["/agentify", "Agentify"],
    ["/business", "Business Console"],
    ["/activity", "Agent Activity"],
  ])("renders %s", (path, title) => {
    renderAt(path);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText("User:")).toBeInTheDocument();
  });

  it("opens the AgentPass modal, authorizes, and commits the sandbox amount", async () => {
    const user = userEvent.setup();
    renderAt("/mission");
    await user.click(screen.getByRole("button", { name: "Review $487" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Authorize once" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("$2,504.60")).toBeInTheDocument();
  });

  it("closes the modal on Escape without deciding", async () => {
    const user = userEvent.setup();
    renderAt("/mission");
    await user.click(screen.getByRole("button", { name: "Review $487" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review $487" })).toBeInTheDocument();
  });

  it("publishes an analyzed business into the market", async () => {
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));
    await user.click(screen.getByRole("button", { name: "Publish (demo)" }));
    await user.click(screen.getByRole("link", { name: /AgentMarket/ }));
    expect(screen.getByRole("heading", { name: "Bluegrass Bakery" })).toBeInTheDocument();
  });
});
