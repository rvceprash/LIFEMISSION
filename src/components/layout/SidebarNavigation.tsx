import { NavLink } from "react-router-dom";
import { ROUTES } from "../../app/routes";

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
