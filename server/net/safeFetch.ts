import http from "node:http";
import https from "node:https";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import zlib from "node:zlib";
import { AgentifyError } from "./errors";
import { blockedHostname, isBlockedAddress, type AddressPolicy } from "./addressPolicy";

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface SafeFetchOptions {
  resolver?: Resolver;
  isBlocked?: AddressPolicy;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Ports that may be contacted. Default: 80 and 443 only. */
  allowedPorts?: number[];
  /** Accepted content types (prefix match). */
  accept?: string[];
}

export interface SafeFetchResult {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
  bytes: number;
  redirects: string[];
  /** Access-Control-Allow-Origin as served (informational; browsers enforce CORS). */
  cors?: string;
  /** Allow-listed response headers (pagination / rate limits), lower-cased. */
  headers: Record<string, string>;
}

/** Only these response headers are surfaced to callers. */
const EXPOSED_HEADERS = ["x-total-count", "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "etag", "last-modified"];
const pickHeaders = (h: Record<string, string | string[] | undefined>) =>
  Object.fromEntries(EXPOSED_HEADERS.filter((k) => h[k] !== undefined).map((k) => [k, String(h[k])]));

/** Retry-After as seconds (delta-seconds or HTTP date), capped by the caller. */
export function retryAfterSeconds(v: string | undefined, now = Date.now()): number | undefined {
  if (!v) return undefined;
  if (/^\d+$/.test(v.trim())) return Number(v.trim());
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : Math.max(0, Math.ceil((t - now) / 1000));
}

const DEFAULTS = {
  timeoutMs: 8000,
  maxBytes: 3 * 1024 * 1024,
  maxRedirects: 3,
  allowedPorts: [80, 443],
  accept: ["text/html", "application/xhtml+xml", "text/plain"],
};

const USER_AGENT = "LifeMission-Agentify/0.1 (website capability analysis; read-only; no form submission)";
const UNSUPPORTED_SCHEME = /^(javascript|data|file|ftp|ftps|mailto|blob|about|vbscript|ws|wss|chrome|view-source|gopher|ldap|dict|sftp|ssh|tel):/i;

export const defaultResolver: Resolver = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true, verbatim: true });
  return records.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
};

/**
 * Normalizes user input into an http(s) URL. Adds https:// when no scheme is present.
 * Throws AgentifyError for unsupported schemes, credentials, bad hostnames or ports.
 */
export function normalizeUrl(input: string, allowedPorts: number[] = DEFAULTS.allowedPorts): URL {
  const raw = (input ?? "").trim();
  if (!raw || raw.length > 2048 || /\s/.test(raw)) throw new AgentifyError("INVALID_URL");
  if (UNSUPPORTED_SCHEME.test(raw)) throw new AgentifyError("UNSUPPORTED_SCHEME");

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  let url: URL;
  try {
    url = new URL(hasScheme ? raw : `https://${raw.replace(/^\/+/, "")}`);
  } catch {
    throw new AgentifyError("INVALID_URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new AgentifyError("UNSUPPORTED_SCHEME");
  if (url.username || url.password) throw new AgentifyError("INVALID_URL", "Website addresses with credentials are not supported.");
  url.hash = "";

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new AgentifyError("BLOCKED_ADDRESS", undefined, host);
  } else {
    if (blockedHostname(host)) throw new AgentifyError("BLOCKED_ADDRESS", undefined, host);
    const labels = host.replace(/\.$/, "").split(".");
    const validLabel = (l: string) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(l);
    const tld = labels[labels.length - 1];
    if (labels.length < 2 || !labels.every(validLabel) || !/^([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld)) {
      throw new AgentifyError("INVALID_URL");
    }
  }
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!allowedPorts.includes(port)) throw new AgentifyError("BLOCKED_ADDRESS", undefined, `port ${port}`);
  return url;
}

/** Resolves a hostname and rejects it if ANY address is blocked (fail closed). */
async function resolveSafe(url: URL, resolver: Resolver, isBlocked: AddressPolicy): Promise<ResolvedAddress> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isBlocked(host)) throw new AgentifyError("BLOCKED_ADDRESS", undefined, host);
    return { address: host, family: isIP(host) === 6 ? 6 : 4 };
  }
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolver(host);
  } catch (e) {
    throw new AgentifyError("DNS_FAILED", undefined, String((e as Error).message));
  }
  if (!addresses.length) throw new AgentifyError("DNS_FAILED");
  const bad = addresses.find((a) => isBlocked(a.address));
  if (bad) throw new AgentifyError("BLOCKED_ADDRESS", undefined, `${host} -> ${bad.address}`);
  return addresses[0];
}

interface HopResponse {
  status: number;
  location?: string;
  contentType: string;
  body?: Buffer;
  cors?: string;
  headers: Record<string, string>;
}

interface SendOptions {
  method: "POST";
  body: string;
  headers: Record<string, string>;
  /** Read the body of non-2xx responses too (JSON-RPC errors may arrive with 4xx/5xx). */
  readErrorBody: boolean;
}

function requestOnce(url: URL, pinned: ResolvedAddress, opts: Required<SafeFetchOptions>, deadline: number, readBody: boolean, send?: SendOptions): Promise<HopResponse> {
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new AgentifyError("TIMEOUT"));

    // Pin the connection to the address we validated, so DNS cannot change between check and connect.
    const lookup: LookupFunction = (_hostname, options, callback) => {
      if ((options as { all?: boolean }).all) {
        (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [pinned]);
      } else {
        callback(null, pinned.address, pinned.family);
      }
    };
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request(
      url,
      {
        method: send?.method ?? "GET",
        lookup,
        headers: {
          ...(send?.headers ?? {}),
          ...(send ? { "Content-Length": String(Buffer.byteLength(send.body)) } : {}),
          "User-Agent": USER_AGENT,
          Accept: opts.accept.join(", "),
          "Accept-Encoding": "gzip, deflate, br",
          "Accept-Language": "en",
        },
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers["content-type"] ?? "").toLowerCase();
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, location: String(res.headers.location), contentType, headers: pickHeaders(res.headers) });
        }
        if (!readBody || ((status < 200 || status >= 300) && !send?.readErrorBody)) {
          res.resume();
          return resolve({ status, contentType, headers: pickHeaders(res.headers) });
        }
        const declared = Number(res.headers["content-length"] ?? 0);
        if (declared > opts.maxBytes) {
          res.destroy();
          return reject(new AgentifyError("TOO_LARGE"));
        }
        const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
        const stream =
          encoding === "gzip" ? res.pipe(zlib.createGunzip())
          : encoding === "deflate" ? res.pipe(zlib.createInflate())
          : encoding === "br" ? res.pipe(zlib.createBrotliDecompress())
          : res;
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > opts.maxBytes) {
            req.destroy(new AgentifyError("TOO_LARGE"));
            return;
          }
          chunks.push(chunk);
        });
        stream.on("end", () => resolve({ status, contentType, body: Buffer.concat(chunks), cors: res.headers["access-control-allow-origin"] ? String(res.headers["access-control-allow-origin"]) : undefined, headers: pickHeaders(res.headers) }));
        stream.on("error", (e) => reject(e instanceof AgentifyError ? e : new AgentifyError("UNREACHABLE", undefined, e.message)));
      },
    );
    const timer = setTimeout(() => req.destroy(new AgentifyError("TIMEOUT")), remaining);
    req.on("close", () => clearTimeout(timer));
    req.on("error", (e) => reject(e instanceof AgentifyError ? e : new AgentifyError("UNREACHABLE", undefined, e.message)));
    req.end(send?.body);
  });
}

function decode(body: Buffer, contentType: string): string {
  const charset = contentType.match(/charset=([^;]+)/)?.[1]?.trim().replace(/"/g, "") || "utf-8";
  try {
    return new TextDecoder(charset, { fatal: false }).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

function looksLikeHtml(body: Buffer): boolean {
  const head = body.subarray(0, 512).toString("utf8").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || head.includes("<head");
}

/**
 * Fetches a public web page safely: validates the URL, resolves DNS and blocks private
 * destinations, pins the connection to the validated IP, re-validates every redirect,
 * and enforces timeout, redirect and size limits. Never sends cookies or credentials.
 */
export async function safeFetch(input: string | URL, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const opts: Required<SafeFetchOptions> = {
    resolver: options.resolver ?? defaultResolver,
    isBlocked: options.isBlocked ?? isBlockedAddress,
    timeoutMs: options.timeoutMs ?? DEFAULTS.timeoutMs,
    maxBytes: options.maxBytes ?? DEFAULTS.maxBytes,
    maxRedirects: options.maxRedirects ?? DEFAULTS.maxRedirects,
    allowedPorts: options.allowedPorts ?? DEFAULTS.allowedPorts,
    accept: options.accept ?? DEFAULTS.accept,
  };
  const start = typeof input === "string" ? normalizeUrl(input, opts.allowedPorts) : input;
  const deadline = Date.now() + opts.timeoutMs;
  const redirects: string[] = [];
  let current = start;

  for (let hop = 0; ; hop++) {
    const pinned = await resolveSafe(current, opts.resolver, opts.isBlocked);
    const res = await requestOnce(current, pinned, opts, deadline, true);

    if (res.location) {
      if (hop >= opts.maxRedirects) throw new AgentifyError("TOO_MANY_REDIRECTS");
      let next: URL;
      try {
        next = new URL(res.location, current);
      } catch {
        throw new AgentifyError("UNREACHABLE", undefined, "invalid redirect");
      }
      // Every redirect target goes through the same scheme/host/port/DNS checks.
      current = normalizeUrl(next.toString(), opts.allowedPorts);
      redirects.push(current.toString());
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      throw new AgentifyError("HTTP_ERROR", `Website could not be verified. It responded with HTTP ${res.status}.`, undefined, res.status, retryAfterSeconds(res.headers["retry-after"]));
    }
    const body = res.body ?? Buffer.alloc(0);
    const accepted = opts.accept.some((t) => res.contentType.startsWith(t));
    if (!accepted && !(res.contentType === "" && looksLikeHtml(body))) throw new AgentifyError("NOT_HTML", undefined, res.contentType);
    return {
      url: start.toString(),
      finalUrl: current.toString(),
      status: res.status,
      contentType: res.contentType.split(";")[0] || "text/html",
      body: decode(body, res.contentType),
      bytes: body.length,
      redirects,
      cors: res.cors,
      headers: res.headers,
    };
  }
}

/** Request headers a caller may set on a safe POST (never cookies or credentials). */
const ALLOWED_POST_HEADERS = new Set(["content-type", "accept", "a2a-version"]);

export interface SafePostResult {
  url: string;
  status: number;
  contentType: string;
  body: string;
  bytes: number;
  headers: Record<string, string>;
}

/**
 * POSTs a JSON body to a public endpoint with the same protections as safeFetch: URL/scheme/port
 * validation, DNS resolution against the address policy, connection pinned to the validated IP,
 * timeout and size cap. Redirects are NOT followed (a redirect is returned as an error status).
 * Only allow-listed headers are sent; no cookies, no Authorization. Non-2xx bodies are returned
 * (status included) so protocol errors can be parsed.
 */
export async function safePostJson(input: string, body: string, headers: Record<string, string>, options: SafeFetchOptions = {}): Promise<SafePostResult> {
  const opts: Required<SafeFetchOptions> = {
    resolver: options.resolver ?? defaultResolver,
    isBlocked: options.isBlocked ?? isBlockedAddress,
    timeoutMs: options.timeoutMs ?? DEFAULTS.timeoutMs,
    maxBytes: options.maxBytes ?? DEFAULTS.maxBytes,
    maxRedirects: 0,
    allowedPorts: options.allowedPorts ?? DEFAULTS.allowedPorts,
    accept: options.accept ?? ["application/json"],
  };
  const url = normalizeUrl(input, opts.allowedPorts);
  const safeHeaders = Object.fromEntries(Object.entries(headers).filter(([k]) => ALLOWED_POST_HEADERS.has(k.toLowerCase())));
  const pinned = await resolveSafe(url, opts.resolver, opts.isBlocked);
  const res = await requestOnce(url, pinned, opts, Date.now() + opts.timeoutMs, true, { method: "POST", body, headers: safeHeaders, readErrorBody: true });
  const buf = res.body ?? Buffer.alloc(0);
  return { url: url.toString(), status: res.status, contentType: res.contentType.split(";")[0], body: decode(buf, res.contentType), bytes: buf.length, headers: res.headers };
}
