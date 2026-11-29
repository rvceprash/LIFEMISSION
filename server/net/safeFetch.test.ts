import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { normalizeUrl, safeFetch } from "./safeFetch";
import { isBlockedAddress } from "./addressPolicy";
import { AgentifyError } from "./errors";
import { html, startServer, testFetchOptions } from "../test/helpers";

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "OK";
  } catch (e) {
    return e instanceof AgentifyError ? e.code : `UNEXPECTED: ${(e as Error).message}`;
  }
};
const codeSync = (fn: () => unknown) => code(Promise.resolve().then(fn));

describe("normalizeUrl", () => {
  it("adds https:// when no scheme is given", () => {
    expect(normalizeUrl("example.com").toString()).toBe("https://example.com/");
    expect(normalizeUrl("  www.example.com/path#x ").toString()).toBe("https://www.example.com/path");
  });
  it("keeps explicit http(s)", () => {
    expect(normalizeUrl("http://example.com").protocol).toBe("http:");
  });
  it.each(["", "   ", "not a url", "http://", "https://exa mple.com", "example", "https://-bad-.com", "https://example.c0m"])(
    "rejects invalid input %j",
    async (u) => expect(await codeSync(() => normalizeUrl(u))).toBe("INVALID_URL"),
  );
  it.each(["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "ftp://example.com", "mailto:a@b.com", "ws://example.com"])(
    "rejects unsupported scheme %s",
    async (u) => expect(await codeSync(() => normalizeUrl(u))).toBe("UNSUPPORTED_SCHEME"),
  );
  it.each([
    "localhost", "http://localhost:80", "https://app.localhost", "127.0.0.1", "http://127.0.0.1", "http://[::1]/", "http://10.1.2.3",
    "http://192.168.1.1", "http://172.16.0.1", "http://169.254.169.254/latest/meta-data", "http://metadata.google.internal",
    "http://[::ffff:127.0.0.1]/", "http://0.0.0.0", "http://100.64.0.1", "http://[fe80::1]/", "http://[fd00::1]/", "printer.local",
  ])("blocks local/private/metadata destination %s", async (u) => expect(await codeSync(() => normalizeUrl(u))).toBe("BLOCKED_ADDRESS"));
  it("rejects credentials in the URL and non-standard ports", async () => {
    expect(await codeSync(() => normalizeUrl("https://user:pass@example.com"))).toBe("INVALID_URL");
    expect(await codeSync(() => normalizeUrl("https://example.com:8443"))).toBe("BLOCKED_ADDRESS");
  });
});

describe("address policy", () => {
  it.each(["127.0.0.1", "127.9.9.9", "10.0.0.1", "172.31.255.255", "192.168.0.1", "169.254.169.254", "0.0.0.0", "::1", "::", "fc00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "224.0.0.1", "not-an-ip"])(
    "blocks %s",
    (a) => expect(isBlockedAddress(a)).toBe(true),
  );
  it.each(["93.184.216.34", "8.8.8.8", "2606:2800:220:1:248:1893:25c8:1946", "1.1.1.1"])("allows public %s", (a) =>
    expect(isBlockedAddress(a)).toBe(false),
  );
});

describe("safeFetch", () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let base: string;
  let opts: ReturnType<typeof testFetchOptions>;

  beforeAll(async () => {
    srv = await startServer({
      "/": (_q, r) => {
        r.setHeader("content-type", "text/html; charset=utf-8");
        r.end(html("<h1>Hello</h1>", "<title>Site</title>"));
      },
      "/redirect-ok": (_q, r) => {
        r.statusCode = 302;
        r.setHeader("location", "/");
        r.end();
      },
      "/redirect-private": (_q, r) => {
        r.statusCode = 302;
        r.setHeader("location", `http://internal.test:${srv.port}/`);
        r.end();
      },
      "/redirect-metadata": (_q, r) => {
        r.statusCode = 301;
        r.setHeader("location", "http://169.254.169.254/latest/meta-data/");
        r.end();
      },
      "/loop": (_q, r) => {
        r.statusCode = 302;
        r.setHeader("location", "/loop");
        r.end();
      },
      "/slow": () => {
        /* never responds */
      },
      "/huge": (_q, r) => {
        r.setHeader("content-type", "text/html");
        const chunk = "x".repeat(64 * 1024);
        for (let i = 0; i < 40; i++) r.write(chunk);
        r.end();
      },
      "/json": (_q, r) => {
        r.setHeader("content-type", "application/json");
        r.end("{}");
      },
      "/missing": (_q, r) => {
        r.statusCode = 404;
        r.end("nope");
      },
    });
    base = `http://site.test:${srv.port}`;
    opts = testFetchOptions(srv.port, { "site.test": "127.0.0.1", "internal.test": "10.0.0.8", "rebind.test": "127.0.0.2" });
  });
  afterAll(() => srv.close());

  it("fetches a reachable website with evidence", async () => {
    const r = await safeFetch(`${base}/`, opts);
    expect(r.status).toBe(200);
    expect(r.contentType).toBe("text/html");
    expect(r.body).toContain("<h1>Hello</h1>");
    expect(r.finalUrl).toBe(`${base}/`);
  });
  it("follows a same-site redirect and records it", async () => {
    const r = await safeFetch(`${base}/redirect-ok`, opts);
    expect(r.finalUrl).toBe(`${base}/`);
    expect(r.redirects).toEqual([`${base}/`]);
  });
  it("reports a nonexistent domain as DNS_FAILED", async () => {
    expect(await code(safeFetch(`http://does-not-exist.test:${srv.port}/`, opts))).toBe("DNS_FAILED");
  });
  it("blocks a hostname that resolves to a private IP", async () => {
    expect(await code(safeFetch(`http://internal.test:${srv.port}/`, opts))).toBe("BLOCKED_ADDRESS");
  });
  it("blocks other loopback addresses even when 127.0.0.1 is allowed", async () => {
    expect(await code(safeFetch(`http://rebind.test:${srv.port}/`, opts))).toBe("BLOCKED_ADDRESS");
  });
  it("re-validates redirect targets: redirect to a private IP is blocked", async () => {
    expect(await code(safeFetch(`${base}/redirect-private`, opts))).toBe("BLOCKED_ADDRESS");
  });
  it("blocks redirects to the metadata endpoint", async () => {
    expect(await code(safeFetch(`${base}/redirect-metadata`, opts))).toBe("BLOCKED_ADDRESS");
  });
  it("enforces the redirect limit", async () => {
    expect(await code(safeFetch(`${base}/loop`, opts))).toBe("TOO_MANY_REDIRECTS");
  });
  it("times out slow websites", async () => {
    expect(await code(safeFetch(`${base}/slow`, { ...opts, timeoutMs: 300 }))).toBe("TIMEOUT");
  });
  it("enforces the response-size limit", async () => {
    expect(await code(safeFetch(`${base}/huge`, { ...opts, maxBytes: 512 * 1024 }))).toBe("TOO_LARGE");
  });
  it("rejects non-HTML content", async () => {
    expect(await code(safeFetch(`${base}/json`, opts))).toBe("NOT_HTML");
  });
  it("reports HTTP errors", async () => {
    expect(await code(safeFetch(`${base}/missing`, opts))).toBe("HTTP_ERROR");
  });
  it("uses real DNS by default and fails closed for localhost", async () => {
    expect(await code(safeFetch("http://localhost/"))).toBe("BLOCKED_ADDRESS");
  });
});
