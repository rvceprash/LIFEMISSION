import type { AgentPricing } from "../../shared/agentify";

const CURRENCY = /^[A-Z]{3}$/;
const MAX_AMOUNT = 100_000;

/**
 * Validates pricing entered by a business owner for their own Agentified listing.
 * The `source` is decided here, never taken from the client: owner-entered prices are
 * "business-owner"; a free listing is the owner acting as publisher ("free" has no
 * business-owner source). Clients can never claim "platform" or "external".
 * Returns null when invalid.
 */
export function parseOwnerPricing(input: unknown): AgentPricing | null {
  if (!input || typeof input !== "object") return null;
  const p = input as Record<string, unknown>;
  const amountOk = typeof p.amount === "number" && Number.isFinite(p.amount) && p.amount > 0 && p.amount <= MAX_AMOUNT;
  const amount = amountOk ? Math.round((p.amount as number) * 100) / 100 : 0;
  const currency = typeof p.currency === "string" ? p.currency.trim().toUpperCase() : "";
  switch (p.type) {
    case "free":
      return { type: "free", source: "publisher" };
    case "quote-required":
      return { type: "quote-required", source: "business-owner" };
    case "per-task":
      return amountOk && CURRENCY.test(currency) ? { type: "per-task", amount, currency, source: "business-owner" } : null;
    case "subscription":
      return amountOk && CURRENCY.test(currency) && (p.interval === "month" || p.interval === "year")
        ? { type: "subscription", amount, currency, interval: p.interval, source: "business-owner" }
        : null;
    default:
      return null; // "unspecified" is reserved for imported external agents
  }
}
