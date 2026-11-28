/**
 * Demo-mode application state. Everything here is in-memory seed data,
 * kept separate from (future) Firestore-backed state per guide §9.1.7.
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { Agent } from "../../types/agent";
import type { ActivityEvent, Mission } from "../../types/mission";
import { createSeedMission, seedActivity, seedAgents } from "../../demo/seed";

interface DemoContextValue {
  agents: Agent[];
  mission: Mission;
  activity: ActivityEvent[];
  toastMessage: string | null;
  authorizingTaskId: string | null;
  startMission(goal: string): void;
  openAuthorization(taskId: string): void;
  closeAuthorization(): void;
  authorizeTask(taskId: string): void;
  denyTask(taskId: string): void;
  publishAgent(agent: Agent): void;
  logEvent(actor: string, message: string): void;
  toast(message: string): void;
}

const DemoContext = createContext<DemoContextValue | null>(null);

export function DemoProvider({ children }: { children: ReactNode }) {
  const [agents, setAgents] = useState<Agent[]>(seedAgents);
  const [mission, setMission] = useState<Mission>(() => createSeedMission());
  const [activity, setActivity] = useState<ActivityEvent[]>(() => seedActivity());
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [authorizingTaskId, setAuthorizingTaskId] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const eventSeq = useRef(0);

  const toast = useCallback((message: string) => {
    setToastMessage(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMessage(null), 2600);
  }, []);

  const logEvent = useCallback((actor: string, message: string) => {
    eventSeq.current += 1;
    setActivity((prev) => [...prev, { id: `live-${eventSeq.current}`, at: new Date(), actor, message }]);
  }, []);

  const startMission = useCallback(
    (goal: string) => {
      const trimmed = goal.trim();
      setMission(createSeedMission(trimmed || undefined));
      setActivity(seedActivity());
      logEvent("You", `Mission submitted: “${trimmed}”`);
    },
    [logEvent],
  );

  const resolveTask = useCallback(
    (taskId: string, approved: boolean) => {
      setMission((m) => {
        const task = m.tasks.find((t) => t.id === taskId);
        if (!task || task.status !== "waiting_approval") return m;
        const amount = approved ? (task.request?.amount ?? 0) : 0;
        return {
          ...m,
          status: "running",
          committed: m.committed + amount,
          tasks: m.tasks.map((t) => (t.id === taskId ? { ...t, status: approved ? "done" : "denied" } : t)),
        };
      });
      setAuthorizingTaskId(null);
    },
    [],
  );

  const describe = useCallback(
    (taskId: string) => {
      const task = mission.tasks.find((t) => t.id === taskId);
      const req = task?.status === "waiting_approval" ? task.request : undefined;
      const name = agents.find((a) => a.id === req?.agentId)?.name ?? "Agent";
      return { req, name };
    },
    [mission, agents],
  );

  const authorizeTask = useCallback(
    (taskId: string) => {
      const { req, name } = describe(taskId);
      if (!req) return;
      resolveTask(taskId, true);
      logEvent("You", `Authorized ${name} (${req.scope}) for $${req.amount} + ${req.dataScopes.join(", ")} — sandbox.`);
      logEvent(name, `Executed ${req.capability} within mandate (simulated — no real booking or payment).`);
      toast(`Authorized once · ${name} can execute within this mandate`);
    },
    [describe, resolveTask, logEvent, toast],
  );

  const denyTask = useCallback(
    (taskId: string) => {
      const { req, name } = describe(taskId);
      if (!req) return;
      resolveTask(taskId, false);
      logEvent("You", `Denied ${name}'s request. No data shared, no money committed.`);
      toast("Authorization denied");
    },
    [describe, resolveTask, logEvent, toast],
  );

  const publishAgent = useCallback(
    (agent: Agent) => {
      setAgents((prev) => (prev.some((a) => a.id === agent.id) ? prev : [...prev, agent]));
      logEvent("Agentify", `${agent.name} published to AgentMarket (demo registry).`);
    },
    [logEvent],
  );

  const value = useMemo<DemoContextValue>(
    () => ({
      agents, mission, activity, toastMessage, authorizingTaskId,
      startMission,
      openAuthorization: setAuthorizingTaskId,
      closeAuthorization: () => setAuthorizingTaskId(null),
      authorizeTask, denyTask, publishAgent, logEvent, toast,
    }),
    [agents, mission, activity, toastMessage, authorizingTaskId, startMission, authorizeTask, denyTask, publishAgent, logEvent, toast],
  );

  return <DemoContext.Provider value={value}>{children}</DemoContext.Provider>;
}

export function useDemo() {
  const ctx = useContext(DemoContext);
  if (!ctx) throw new Error("useDemo must be used inside DemoProvider");
  return ctx;
}
