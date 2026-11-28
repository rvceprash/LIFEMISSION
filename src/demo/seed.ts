/**
 * DEMO SEED DATA.
 * Nothing in this file is a real, reachable agent or a real transaction.
 * Every agent is marked `isDemo: true` and `verificationStatus: "unverified"`
 * so the UI never claims verification that has not actually run.
 */
import type { Agent } from "../types/agent";
import type { ActivityEvent, Mission } from "../types/mission";

const demoAgent = (a: Omit<Agent, "isDemo" | "status" | "verificationStatus">): Agent => ({
  ...a,
  status: "draft",
  verificationStatus: "unverified",
  isDemo: true,
});

export const seedAgents: Agent[] = [
  demoAgent({
    id: "apartmentscout", name: "ApartmentScout", initials: "AS", category: "Housing",
    description: "Find and compare apartments", type: "lifemission-native", providerName: "LifeMission",
    capabilities: ["housing.search", "housing.compare"],
    capabilityMaturity: { "housing.search": "read", "housing.compare": "read" },
    pricing: { model: "demo", amount: 3.2, currency: "USD" },
  }),
  demoAgent({
    id: "moveplanner", name: "MovePlanner", initials: "MP", category: "Moving",
    description: "Compare movers and coordinate relocation", type: "lifemission-native", providerName: "LifeMission",
    capabilities: ["moving.quote", "moving.book"],
    capabilityMaturity: { "moving.quote": "read", "moving.book": "transaction" },
    pricing: { model: "demo", amount: 4.99, currency: "USD" },
  }),
  demoAgent({
    id: "fiberfinder", name: "FiberFinder", initials: "FF", category: "Internet",
    description: "Compare broadband availability and plans", type: "community", providerName: "Open Agentic Web community",
    capabilities: ["internet.availability", "internet.compare"],
    capabilityMaturity: { "internet.availability": "read", "internet.compare": "read" },
    pricing: { model: "demo", amount: 1.8, currency: "USD" },
  }),
  demoAgent({
    id: "trippilot", name: "TripPilot", initials: "TP", category: "Travel",
    description: "Search and assemble travel itineraries (Amadeus integration planned)", type: "api-connected",
    providerName: "LifeMission",
    capabilities: ["travel.flights.search"],
    capabilityMaturity: { "travel.flights.search": "read" },
    pricing: { model: "demo", amount: 3.9, currency: "USD" },
  }),
  demoAgent({
    id: "petmove", name: "PetMove", initials: "PM", category: "Pet transport",
    description: "Coordinate pet relocation services", type: "companion", providerName: "Demo provider",
    capabilities: ["pets.transport.search"],
    capabilityMaturity: { "pets.transport.search": "read" },
    pricing: { model: "demo", amount: 5.4, currency: "USD" },
  }),
  demoAgent({
    id: "utilityswitch", name: "UtilitySwitch", initials: "US", category: "Utilities",
    description: "Compare and initiate utility setup", type: "community", providerName: "Open Agentic Web community",
    capabilities: ["utilities.compare", "utilities.setup"],
    capabilityMaturity: { "utilities.compare": "read", "utilities.setup": "action" },
    pricing: { model: "demo", amount: 2.1, currency: "USD" },
  }),
];

export const DEFAULT_GOAL = "Move me from Louisville to Austin next month within a $3,000 setup budget";

export function createSeedMission(rawGoal: string = DEFAULT_GOAL): Mission {
  return {
    id: "LM-DEMO-1",
    title: "Relocate to Austin",
    rawGoal,
    status: "waiting_approval",
    mandate: {
      totalBudget: 3000,
      currency: "USD",
      categoryLimits: { Moving: 750, Travel: 500 },
      expiresInDays: 30,
    },
    committed: 0,
    serviceFees: 8.4,
    tasks: [
      { id: "t1", label: "Research neighborhoods & housing", agentId: "apartmentscout", status: "done" },
      { id: "t2", label: "Compare movers", agentId: "moveplanner", status: "done" },
      {
        id: "t3", label: "Authorize moving service", agentId: "moveplanner", status: "waiting_approval",
        request: {
          agentId: "moveplanner", capability: "moving.book", category: "Moving",
          amount: 487, currency: "USD", dataScopes: ["pickup_address", "destination_address"], scope: "once",
        },
      },
      { id: "t4", label: "Set up internet", agentId: "fiberfinder", status: "pending" },
      { id: "t5", label: "Build final mission receipt", status: "pending" },
    ],
  };
}

export function seedActivity(start = new Date()): ActivityEvent[] {
  const at = (s: number) => new Date(start.getTime() + s * 1000);
  return [
    { id: "e1", at: at(0), actor: "LifeMission", message: "Mission decomposed into housing, moving, internet." },
    { id: "e2", at: at(1), actor: "AgentMarket", message: "Capability query returned 3 demo agents for housing, moving and internet." },
    { id: "e3", at: at(2), actor: "AgentPass", message: "ApartmentScout: read-only capability permitted (demo — no verification run)." },
    { id: "e4", at: at(4), actor: "ApartmentScout", message: "Returned sample housing results (demo data)." },
    { id: "e5", at: at(6), actor: "AgentPass", message: "MovePlanner requested $487 transaction + addresses. Human approval required." },
  ];
}
