import { describe, expect, it } from "vitest";
import { evaluateRequest } from "./policy";
import { parseQuery, searchAgents } from "./search";
import { analyzeBusiness, businessNameFromUrl, toManifest } from "./agentify";
import { createSeedMission, seedAgents } from "./seed";
import type { AuthorityRequest } from "../types/mission";

const mandate = createSeedMission().mandate;
const req = (o: Partial<AuthorityRequest> = {}): AuthorityRequest => ({
  agentId: "moveplanner", capability: "moving.book", category: "Moving", amount: 487, currency: "USD",
  dataScopes: ["pickup_address"], scope: "once", ...o,
});

describe("evaluateRequest (demo policy)", () => {
  it("requires approval for an in-mandate transaction with sensitive data", () => {
    expect(evaluateRequest(req(), mandate, 0).decision).toBe("approval_required");
  });
  it("denies amounts above the category limit", () => {
    expect(evaluateRequest(req({ amount: 900 }), mandate, 0).decision).toBe("denied");
  });
  it("denies when remaining budget is exceeded", () => {
    expect(evaluateRequest(req({ amount: 400 }), mandate, 2800).decision).toBe("denied");
  });
  it("fails closed for categories with no mandate", () => {
    expect(evaluateRequest(req({ category: "Pets" }), mandate, 0).decision).toBe("denied");
  });
  it("allows zero-cost requests without sensitive data", () => {
    expect(evaluateRequest(req({ amount: 0, dataScopes: [] }), mandate, 0).decision).toBe("allowed");
  });
});

describe("searchAgents", () => {
  it("parses price limits", () => {
    expect(parseQuery("find a mover under $5").maxPrice).toBe(5);
  });
  it("matches by category stem and price", () => {
    expect(searchAgents(seedAgents, "find a mover under $5").map((a) => a.id)).toEqual(["moveplanner"]);
  });
  it("returns everything for an empty query", () => {
    expect(searchAgents(seedAgents, "")).toHaveLength(seedAgents.length);
  });
  it("matches agent type", () => {
    expect(searchAgents(seedAgents, "community").every((a) => a.type === "community")).toBe(true);
  });
});

describe("agentify demo analysis", () => {
  it("derives a business name from the URL", () => {
    expect(businessNameFromUrl("https://bluegrassbakery.example")).toBe("Bluegrass Bakery");
  });
  it("flags transactional capabilities for approval", () => {
    const a = analyzeBusiness(
      "https://bluegrassbakery.example",
      "Browse products, check store hours, request a custom cake quote, place an order.",
    );
    expect(a.capabilities.map((c) => c.id)).toEqual([
      "bluegrassbakery.product", "bluegrassbakery.hour", "bluegrassbakery.quote", "bluegrassbakery.order",
    ]);
    expect(toManifest(a).approval).toEqual(["bluegrassbakery.order"]);
  });
});
