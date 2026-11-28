import { NavLink } from "react-router-dom";
import { ROUTES } from "../../app/routes";
import { displayName, useAuth } from "../../app/providers/AuthProvider";
import { useDemo } from "../../app/providers/DemoProvider";

function UserPanel() {
  const { user, signOut } = useAuth();
  const { toast } = useDemo();

  // On success the route gate (RequireAuth) sends the user to /login.
  async function onSignOut() {
    try {
      await signOut();
    } catch {
      toast("Sign out failed — please try again");
    }
  }

  if (!user) return null;

  return (
    <div className="userbox" aria-label="Account">
      <div className="userline" title={user.email ?? undefined}>
        <span className="userlabel">User:</span> <span className="username">{displayName(user)}</span>
      </div>
      <button type="button" className="navaction" onClick={onSignOut}>
        <span aria-hidden="true">⎋</span> Sign out
      </button>
    </div>
  );
}

export function SidebarNavigation() {
  return (
    <aside className="side">
      <div className="logo">
        LifeMission <span>OS</span>
      </div>
      <div className="tag">Open agent economy platform</div>
      <nav className="nav" aria-label="Main">
        {ROUTES.filter((r) => !r.hidden).map((r) => (
          <NavLink key={r.path} to={r.path} end={r.path === "/"}>
            <span aria-hidden="true">{r.icon}</span> {r.label}
          </NavLink>
        ))}
      </nav>
      <UserPanel />
      <div className="sidefoot">
        Demo mode prototype
        <br />
        Consumer + business + agent flows
        <br />
        <b>No real transactions</b>
      </div>
    </aside>
  );
}
