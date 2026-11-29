import { describe, expect, it } from "vitest";
import { evaluateCapability } from "./policy";
import type { AgentCapability, RegistryAgent } from "../../shared/agentify";

const cap = (id: string, mode: AgentCapability["mode"], executable: boolean): AgentCapability => ({
  id, name: id, description: "", mode, confidence: 0.9, evidence: [], requiresApproval: mode !== "read", executable, readiness: executable ? "executable" : "validated", accepted: true,
});
const agent = (caps: AgentCapability[], over: Partial<RegistryAgent> = {}) =>
  ({ id: "a1", status: "PUBLISHED", verificationStatus: "PARTIALLY_VERIFIED", capabilities: caps, ...over }) as RegistryAgent;

describe("AgentPass policy (server)", () => {
  it("allows executable reads", () => {
    expect(evaluateCapability(agent([cap("x.read", "read", true)]), { capabilityId: "x.read" }).decision).toBe("allowed");
  });
  it("requires approval for executable actions", () => {
    expect(evaluateCapability(agent([cap("x.act", "action", true)]), { capabilityId: "x.act" }).decision).toBe("approval_required");
  });
  it("requires approval + mandate for transactions, and an amount", () => {
    const a = agent([cap("travel.flight.book", "transaction", true)]);
    expect(evaluateCapability(a, { capabilityId: "travel.flight.book" }).decision).toBe("denied");
    expect(evaluateCapability(a, { capabilityId: "travel.flight.book", amount: 250 })).toMatchObject({ decision: "approval_required", requiresMandate: true });
  });
  it("denies non-executable capabilities regardless of mode", () => {
    for (const mode of ["read", "action", "transaction"] as const) {
      expect(evaluateCapability(agent([cap("c", mode, false)]), { capabilityId: "c", amount: 10 }).decision).toBe("denied");
    }
  });
  it("fails closed for unknown agents, unpublished/unverified agents and undeclared capabilities", () => {
    const c = [cap("c", "read", true)];
    expect(evaluateCapability(null, { capabilityId: "c" }).decision).toBe("denied");
    expect(evaluateCapability(agent(c, { status: "DISABLED" }), { capabilityId: "c" }).decision).toBe("denied");
    expect(evaluateCapability(agent(c, { verificationStatus: "FAILED" }), { capabilityId: "c" }).decision).toBe("denied");
    expect(evaluateCapability(agent(c), { capabilityId: "other" }).decision).toBe("denied");
  });
});
