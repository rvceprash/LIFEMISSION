import type { AgentifyDraft } from "../../../shared/agentify";

export interface OnboardingStep {
  title: string;
  description: string;
  done: boolean;
}

/**
 * Onboarding progress derived only from the persisted draft (as returned by the backend), so it is
 * the same after a page refresh. Never from styling or click history.
 *  - Normal website:            Analyze → Generate → Verify → Publish
 *  - Existing OAW site:         Discover → Inspect → Verify → Import
 */
export function onboardingSteps(d: AgentifyDraft | null): { flow: "agentify" | "import"; steps: OnboardingStep[] } {
  const pass = (k: keyof AgentifyDraft["checks"]) => d?.checks?.[k]?.state === "pass";
  const published = d?.status === "PUBLISHED" && !!d.publishedAgentId;

  if (d?.resultType === "existing-agentic-site" && d.existing) {
    const s = d.existing;
    return {
      flow: "import",
      steps: [
        { title: "1. Discover", description: "Verify the website and find its published OAW agent.", done: pass("website") && !!s.manifestUrl },
        {
          title: "2. Inspect",
          description: "Read the manifest, every network and the site actions.",
          done: s.networks.length > 0 && s.networks.every((n) => n.definitionFetched) && (!s.actions || !s.actions.moduleUrl || s.actions.moduleFetched),
        },
        { title: "3. Verify", description: "Official validation and a network load from the original URL.", done: pass("oawManifest") && pass("oawNetwork") && pass("networkLoad") },
        { title: "4. Import", description: "List it in AgentMarket with its original URLs.", done: published },
      ],
    };
  }
  return {
    flow: "agentify",
    steps: [
      { title: "1. Analyze", description: "Verify the website and discover capabilities.", done: !!d && d.capabilities.length > 0 },
      { title: "2. Generate", description: "Create the agent record and OAW manifest + network.", done: !!d?.artifacts && !!d.definition },
      {
        title: "3. Verify",
        description: "Validate artifacts and create the AgentPass record.",
        done: pass("oawNetwork") && pass("oawManifest") && (!!d?.demo || pass("agentPassRecord")),
      },
      { title: "4. Publish", description: "List capabilities in AgentMarket.", done: published },
    ],
  };
}
