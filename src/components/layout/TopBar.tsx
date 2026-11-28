import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../app/providers/AuthProvider";

export function TopBar({ title, subtitle }: { title: string; subtitle: string }) {
  const navigate = useNavigate();
  const { user, configured } = useAuth();

  return (
    <div className="top">
      <div>
        <div className="eyebrow">LifeMission OS / Product prototype</div>
        <h1 className="title">{title}</h1>
        <div className="sub">{subtitle}</div>
      </div>
      <div className="actions">
        <span className="pill" title={configured ? "Firebase configured" : "Firebase not configured — demo data only"}>
          Demo mode{configured ? "" : " · offline"}
        </span>
        {user ? (
          <span className="pill small">{user.email ?? "Signed in"}</span>
        ) : (
          <Link className="btn" to="/login">
            Sign in
          </Link>
        )}
        <button type="button" className="btn" onClick={() => navigate("/business")}>
          Business view
        </button>
        <button type="button" className="btn primary" onClick={() => navigate("/mission")}>
          Start a mission
        </button>
      </div>
    </div>
  );
}
