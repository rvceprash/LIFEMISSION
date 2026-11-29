export interface RouteMeta {
  path: string;
  label: string;
  icon: string;
  title: string;
  subtitle: string;
  /** Hidden routes are reachable but not in the sidebar. */
  hidden?: boolean;
}

export const ROUTES: RouteMeta[] = [
  { path: "/", label: "Platform Home", icon: "◈", title: "Platform Home", subtitle: "Create agents. Discover them. Trust them. Put them to work on real-life missions." },
  { path: "/mission", label: "LifeMission", icon: "◎", title: "LifeMission", subtitle: "One outcome, dynamically assembled from specialist agents across the open web." },
  { path: "/market", label: "AgentMarket", icon: "⌕", title: "AgentMarket", subtitle: "A capability marketplace that both humans and agents can search and hire from." },
  { path: "/pass", label: "AgentPass", icon: "◇", title: "AgentPass", subtitle: "Identity, consent, delegated authority and transaction controls for autonomous agents." },
  { path: "/agentify", label: "Agentify", icon: "✦", title: "Agentify", subtitle: "Turn an existing business website into a discoverable, hireable agent." },
  { path: "/business", label: "Business Console", icon: "▦", title: "Business Console", subtitle: "Publish agents, manage capabilities and understand how the agent economy is finding your business." },
  { path: "/oaw", label: "OAW Lab", icon: "⇄", title: "OAW Lab", subtitle: "LifeMission as an Open Agentic Web site: run a published peer network in this browser through the official runtime." },
  { path: "/activity", label: "Agent Activity", icon: "↯", title: "Agent Activity", subtitle: "A transparent execution trace across independent agents and control layers." },
];

export function routeMeta(pathname: string): RouteMeta {
  return ROUTES.find((r) => r.path === pathname) ?? ROUTES[0];
}
