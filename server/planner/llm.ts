import Anthropic from "@anthropic-ai/sdk";

/**
 * Provider-independent LLM boundary for the planner. Each provider returns the raw JSON text of a
 * schema-constrained response; the planner validates it (raw LLM JSON is never trusted).
 *
 * Configuration (server-side environment only; never VITE_*, never sent to the browser):
 *   LLM_PROVIDER        "anthropic" | "openai" (default: anthropic if ANTHROPIC_API_KEY is set, else openai if OPENAI_API_KEY is set)
 *   LLM_MODEL           model id (default: claude-opus-5-5 for anthropic, gpt-5-mini for openai)
 *   ANTHROPIC_API_KEY   Anthropic API key
 *   OPENAI_API_KEY      OpenAI API key
 *   OPENAI_BASE_URL     optional OpenAI-compatible base URL (default https://api.openai.com/v1)
 */

export interface JsonRequest {
  system: string;
  prompt: string;
  schemaName: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
}

export interface LlmClient {
  provider: string;
  model: string;
  /** Returns the model's JSON text. Throws LlmError on transport/provider failure or refusal. */
  generateJson(req: JsonRequest): Promise<string>;
}

export class LlmError extends Error {
  constructor(
    public code: "LLM_UNAVAILABLE" | "LLM_REFUSED" | "LLM_TRUNCATED" | "LLM_BAD_RESPONSE",
    message: string,
  ) {
    super(message);
  }
}

export function createAnthropicClient(opts: { apiKey?: string; model?: string; timeoutMs?: number } = {}): LlmClient {
  const client = new Anthropic({ ...(opts.apiKey ? { apiKey: opts.apiKey } : {}), timeout: opts.timeoutMs ?? 120_000, maxRetries: 2 });
  const model = opts.model ?? "claude-opus-5-5";
  return {
    provider: "anthropic",
    model,
    async generateJson(req) {
      let res;
      try {
        res = await client.beta.messages.create({
          model,
          max_tokens: req.maxTokens ?? 16000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: req.system,
          messages: [{ role: "user", content: req.prompt }],
          output_config: { effort: "medium", format: { type: "json_schema", schema: req.schema } },
        });
      } catch (e) {
        if (e instanceof Anthropic.APIError) throw new LlmError("LLM_UNAVAILABLE", `Anthropic API error ${e.status ?? ""}`.trim());
        throw new LlmError("LLM_UNAVAILABLE", "The LLM provider could not be reached.");
      }
      if (res.stop_reason === "refusal") throw new LlmError("LLM_REFUSED", "The model declined to plan this mission.");
      if (res.stop_reason === "max_tokens") throw new LlmError("LLM_TRUNCATED", "The model response was truncated.");
      const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      if (!text) throw new LlmError("LLM_BAD_RESPONSE", "The model returned no text.");
      return text;
    },
  };
}

export function createOpenAiClient(opts: { apiKey: string; model?: string; baseUrl?: string; timeoutMs?: number; fetchImpl?: typeof fetch }): LlmClient {
  const model = opts.model ?? "gpt-5-mini";
  const base = (opts.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  return {
    provider: "openai",
    model,
    async generateJson(req) {
      let r: Response;
      try {
        r = await doFetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.apiKey}` },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: req.system },
              { role: "user", content: req.prompt },
            ],
            response_format: { type: "json_schema", json_schema: { name: req.schemaName, strict: true, schema: req.schema } },
          }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
        });
      } catch {
        throw new LlmError("LLM_UNAVAILABLE", "The LLM provider could not be reached.");
      }
      // Never surface provider bodies verbatim (they can echo request details); status + error type only.
      const body = (await r.json().catch(() => null)) as { choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[]; error?: { type?: string; code?: string } } | null;
      if (!r.ok) throw new LlmError("LLM_UNAVAILABLE", `OpenAI API error ${r.status}${body?.error?.code ? ` (${body.error.code})` : body?.error?.type ? ` (${body.error.type})` : ""}`);
      const choice = body?.choices?.[0];
      if (choice?.message?.refusal) throw new LlmError("LLM_REFUSED", "The model declined to plan this mission.");
      if (choice?.finish_reason === "length") throw new LlmError("LLM_TRUNCATED", "The model response was truncated.");
      const text = choice?.message?.content;
      if (!text) throw new LlmError("LLM_BAD_RESPONSE", "The model returned no content.");
      return text;
    },
  };
}

/** Builds the configured provider from server environment variables, or null when none is configured. */
export function createLlmFromEnv(env: NodeJS.ProcessEnv = process.env): LlmClient | null {
  const provider = (env.LLM_PROVIDER ?? (env.ANTHROPIC_API_KEY ? "anthropic" : env.OPENAI_API_KEY ? "openai" : "")).toLowerCase();
  const model = env.LLM_MODEL || undefined;
  if (provider === "anthropic") return createAnthropicClient({ model });
  if (provider === "openai" && env.OPENAI_API_KEY) return createOpenAiClient({ apiKey: env.OPENAI_API_KEY, model, baseUrl: env.OPENAI_BASE_URL || undefined });
  return null;
}
