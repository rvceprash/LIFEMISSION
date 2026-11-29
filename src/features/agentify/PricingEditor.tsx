import { useState, type FormEvent } from "react";
import { pricingLabel, type AgentPricing } from "../../../shared/agentify";

type Kind = "free" | "per-task" | "subscription" | "quote-required";

/** Business-owner pricing for an Agentified listing. The server validates it and sets the source. */
export function PricingEditor({ pricing, disabled, onSave }: { pricing: AgentPricing | null | undefined; disabled: boolean; onSave: (p: Record<string, unknown>) => void }) {
  const [kind, setKind] = useState<Kind>(pricing && pricing.type !== "unspecified" ? pricing.type : "per-task");
  const [amount, setAmount] = useState(pricing && "amount" in pricing ? String(pricing.amount) : "");
  const [currency, setCurrency] = useState(pricing && "currency" in pricing ? pricing.currency : "USD");
  const [interval, setInterval] = useState<"month" | "year">(pricing?.type === "subscription" ? pricing.interval : "month");
  const priced = kind === "per-task" || kind === "subscription";

  function submit(e: FormEvent) {
    e.preventDefault();
    onSave({ type: kind, ...(priced ? { amount: Number(amount), currency } : {}), ...(kind === "subscription" ? { interval } : {}) });
  }

  return (
    <form className="form section" onSubmit={submit} aria-label="Pricing">
      <h3 style={{ marginBottom: 4 }}>Pricing</h3>
      <p className="small muted" style={{ marginTop: 0 }}>Current: {pricingLabel(pricing)}</p>
      <label htmlFor="pr-type">Pricing model</label>
      <select id="pr-type" value={kind} onChange={(e) => setKind(e.target.value as Kind)} disabled={disabled}>
        <option value="free">Free</option>
        <option value="per-task">Per task</option>
        <option value="subscription">Subscription</option>
        <option value="quote-required">Quote required</option>
      </select>
      {priced && (
        <div className="grid g2">
          <div>
            <label htmlFor="pr-amount">Amount</label>
            <input id="pr-amount" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required disabled={disabled} />
          </div>
          <div>
            <label htmlFor="pr-currency">Currency</label>
            <input id="pr-currency" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} pattern="[A-Za-z]{3}" required disabled={disabled} />
          </div>
        </div>
      )}
      {kind === "subscription" && (
        <>
          <label htmlFor="pr-interval">Billing interval</label>
          <select id="pr-interval" value={interval} onChange={(e) => setInterval(e.target.value as "month" | "year")} disabled={disabled}>
            <option value="month">Monthly</option>
            <option value="year">Yearly</option>
          </select>
        </>
      )}
      <button type="submit" className="btn" style={{ marginTop: 10 }} disabled={disabled}>
        Save pricing
      </button>
    </form>
  );
}
