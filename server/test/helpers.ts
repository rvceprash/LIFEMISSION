import http from "node:http";
import type { AddressInfo } from "node:net";
import { isBlockedAddress } from "../net/addressPolicy";
import type { SafeFetchOptions } from "../net/safeFetch";

export type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

/** Starts a local HTTP server; routes by path. */
export async function startServer(routes: Record<string, Handler>) {
  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const h = routes[path];
    if (h) return h(req, res);
    res.statusCode = 404;
    res.end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/**
 * Fetch options for tests: hostnames in `hosts` resolve to the given addresses, and ONLY
 * 127.0.0.1 is additionally permitted (so the local test server is reachable). Every other
 * blocked range — including other loopback addresses — stays blocked.
 */
export function testFetchOptions(port: number, hosts: Record<string, string> = {}): SafeFetchOptions {
  return {
    resolver: async (h) => {
      const a = hosts[h];
      if (!a) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${h}`), { code: "ENOTFOUND" });
      return [{ address: a, family: a.includes(":") ? 6 : 4 }];
    },
    isBlocked: (a) => a !== "127.0.0.1" && isBlockedAddress(a),
    allowedPorts: [80, 443, port],
    timeoutMs: 1500,
  };
}

export const html = (body: string, head = "") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
