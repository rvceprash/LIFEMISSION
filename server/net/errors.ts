import type { AgentifyErrorCode } from "../../shared/agentify";

const MESSAGES: Record<AgentifyErrorCode, string> = {
  INVALID_URL: "Enter a valid website address, such as example.com.",
  UNSUPPORTED_SCHEME: "Only http and https websites can be analyzed.",
  BLOCKED_ADDRESS: "This address cannot be analyzed for security reasons.",
  DNS_FAILED: "We couldn't resolve this website.",
  TIMEOUT: "The website did not respond within the allowed time.",
  UNREACHABLE: "Website could not be verified. The site could not be reached.",
  HTTP_ERROR: "Website could not be verified.",
  TOO_MANY_REDIRECTS: "Website could not be verified: it redirected too many times.",
  TOO_LARGE: "This page is too large to analyze safely.",
  NOT_HTML: "This URL does not appear to be a supported website.",
  NO_CAPABILITIES:
    "We verified the website but couldn't confidently identify agent capabilities. Add a business description or review the site.",
};

/** Error with a stable code and a user-safe message (never includes internal addresses). */
export class AgentifyError extends Error {
  constructor(
    readonly code: AgentifyErrorCode,
    message: string = MESSAGES[code],
    /** Server-side diagnostic only; never sent to the browser. */
    readonly internalDetail?: string,
    /** HTTP status for HTTP_ERROR, and Retry-After seconds for 429/503 (rate-limit awareness). */
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "AgentifyError";
  }
}

export const errorMessage = (code: AgentifyErrorCode) => MESSAGES[code];
