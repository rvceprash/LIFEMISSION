import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { SidebarNavigation } from "./SidebarNavigation";
import { TopBar } from "./TopBar";
import { Toast } from "../common/Toast";
import { AuthorizationModal } from "../agentpass/AuthorizationModal";
import { routeMeta } from "../../app/routes";

export function AppShell() {
  const { pathname } = useLocation();
  const meta = routeMeta(pathname);

  useEffect(() => {
    window.scrollTo?.(0, 0);
    document.title = `${meta.title} · LifeMission OS`;
  }, [meta]);

  return (
    <div className="shell">
      <SidebarNavigation />
      <main className="main">
        <TopBar title={meta.title} subtitle={meta.subtitle} />
        <Outlet />
      </main>
      <AuthorizationModal />
      <Toast />
    </div>
  );
}
