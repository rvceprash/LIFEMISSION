import type { Agent } from "../types/agent";

export interface ParsedQuery {
  terms: string[];
  maxPrice?: number;
}

const STOP = new Set(["find", "a", "an", "the", "me", "for", "with", "agent", "agents", "under", "below", "less", "than"]);

/** Parses queries like `find a mover under $5`. */
export function parseQuery(q: string): ParsedQuery {
  const lower = q.toLowerCase();
  const price = lower.match(/(?:under|below|less than|<)\s*\$?(\d+(?:\.\d+)?)/);
  const withoutPrice = price ? lower.replace(price[0], " ") : lower;
  const terms = withoutPrice
    .split(/[^a-z0-9.]+/)
    .filter((t) => t && !STOP.has(t))
    // crude stemming so "movers"/"mover" match "Moving"/"MovePlanner"
    .map((t) => t.replace(/(ers|er|ing|s)$/, ""))
    .filter((t) => t.length > 1);
  return { terms, maxPrice: price ? Number(price[1]) : undefined };
}

export function searchAgents(agents: Agent[], q: string): Agent[] {
  const { terms, maxPrice } = parseQuery(q);
  return agents.filter((a) => {
    if (maxPrice !== undefined && (a.pricing?.amount ?? 0) > maxPrice) return false;
    if (!terms.length) return true;
    const hay = [a.name, a.category, a.description, a.type, ...a.capabilities].join(" ").toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}
