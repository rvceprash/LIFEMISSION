import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./providers/AuthProvider";
import { DemoProvider } from "./providers/DemoProvider";
import { AppShell } from "../components/layout/AppShell";
import { HomePage } from "../features/home/HomePage";
import { MissionPage } from "../features/lifemission/MissionPage";
import { MarketPage } from "../features/agentmarket/MarketPage";
import { PassPage } from "../features/agentpass/PassPage";
import { AgentifyPage } from "../features/agentify/AgentifyPage";
import { BusinessPage } from "../features/business/BusinessPage";
import { ActivityPage } from "../features/activity/ActivityPage";
import { LoginPage } from "../features/auth/LoginPage";

/** Router-agnostic app; wrap in BrowserRouter (main.tsx) or MemoryRouter (tests). */
export function App() {
  return (
    <AuthProvider>
      <DemoProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<HomePage />} />
            <Route path="mission" element={<MissionPage />} />
            <Route path="market" element={<MarketPage />} />
            <Route path="pass" element={<PassPage />} />
            <Route path="agentify" element={<AgentifyPage />} />
            <Route path="business" element={<BusinessPage />} />
            <Route path="activity" element={<ActivityPage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </DemoProvider>
    </AuthProvider>
  );
}
