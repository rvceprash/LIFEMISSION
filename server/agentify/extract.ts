import * as cheerio from "cheerio";
import type { PageEvidence } from "../../shared/agentify";

/**
 * Reduces untrusted HTML to small, structured evidence. No scripts are executed; only
 * JSON-LD blocks are parsed as data. All strings are whitespace-collapsed and length-capped
 * so the analysis (and any future LLM step) never sees raw HTML.
 */

const MAX = { headings: 40, nav: 40, buttons: 60, links: 80, forms: 10, fields: 20, ld: 20, text: 1200, item: 120 };

const clean = (s: string | undefined | null, max = MAX.item) =>
  (s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

const uniq = (xs: string[], limit: number) => [...new Set(xs.filter(Boolean))].slice(0, limit);

export interface ExtractedPage {
  page: PageEvidence;
  /** Same-origin paths worth a second look (services, booking, contact...). */
  candidatePaths: string[];
}

const INTERESTING_PATH = /\/(services?|products?|shop|store|book(ing)?s?|reserv(e|ations?)|contact|menu|order|pricing|rooms?|flights?|appointments?|schedule|quote)(\/|$|\?)/i;

function collectLdTypes(node: unknown, out: { type: string; name?: string }[]) {
  if (out.length >= MAX.ld || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((n) => collectLdTypes(n, out));
  const obj = node as Record<string, unknown>;
  const t = obj["@type"];
  const types = Array.isArray(t) ? t : t ? [t] : [];
  for (const type of types) {
    if (typeof type === "string") out.push({ type: clean(type, 60), name: typeof obj.name === "string" ? clean(obj.name) : undefined });
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === "@graph" || (v && typeof v === "object")) collectLdTypes(v, out);
  }
}

function labelFor($: cheerio.CheerioAPI, el: cheerio.Cheerio<never>): string {
  const id = el.attr("id");
  const byFor = id ? clean($(`label[for="${id.replace(/"/g, "")}"]`).first().text()) : "";
  return clean(
    byFor ||
      el.attr("aria-label") ||
      el.attr("placeholder") ||
      el.attr("name") ||
      el.attr("title") ||
      el.closest("label").text(),
    60,
  );
}

export function extractPage(html: string, pageUrl: string, path = "/"): ExtractedPage {
  const $ = cheerio.load(html, { scriptingEnabled: false });
  const origin = new URL(pageUrl).origin;

  // JSON-LD before stripping scripts (parsed as data only).
  const structuredData: { type: string; name?: string }[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      collectLdTypes(JSON.parse($(el).text().slice(0, 200_000)), structuredData);
    } catch {
      /* malformed JSON-LD is ignored */
    }
  });
  $("script, style, noscript, template, svg, iframe").remove();

  const pageTitle = clean($("title").first().text(), 200);
  const description = clean(
    $('meta[name="description"]').attr("content") || $('meta[property="og:description"]').attr("content"),
    300,
  );
  const siteName = clean($('meta[property="og:site_name"]').attr("content") || $('meta[name="application-name"]').attr("content"));
  const ldName = structuredData.find((d) => /Organization|LocalBusiness|Airline|Hotel|Restaurant|Store|WebSite/i.test(d.type) && d.name)?.name;

  const headings = uniq($("h1, h2, h3").map((_, el) => clean($(el).text())).get(), MAX.headings);
  const navigation = uniq($("nav a, header a, [role=navigation] a").map((_, el) => clean($(el).text(), 60)).get(), MAX.nav);
  const buttons = uniq(
    $('button, input[type=submit], input[type=button], a[role=button], a[class*="btn"], a[class*="button"]')
      .map((_, el) => clean($(el).text() || $(el).attr("value") || $(el).attr("aria-label"), 60))
      .get(),
    MAX.buttons,
  );

  const links: { text: string; path: string }[] = [];
  const candidatePaths = new Set<string>();
  $("a[href]").each((_, el) => {
    if (links.length >= MAX.links) return;
    const href = $(el).attr("href") ?? "";
    let u: URL;
    try {
      u = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (u.origin !== origin || !/^https?:$/.test(u.protocol)) return;
    const text = clean($(el).text() || $(el).attr("aria-label"), 60);
    links.push({ text, path: u.pathname.slice(0, 120) });
    if (INTERESTING_PATH.test(u.pathname) && u.pathname !== path) candidatePaths.add(u.pathname);
  });

  const forms: PageEvidence["forms"] = [];
  $("form").each((_, form) => {
    if (forms.length >= MAX.forms) return;
    const $f = $(form);
    const fields = uniq(
      $f.find("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea")
        .map((_, f) => {
          const $el = $(f) as cheerio.Cheerio<never>;
          const tag = String((f as { tagName?: string }).tagName ?? "").toLowerCase();
          const type = ($el.attr("type") || (tag === "input" ? "text" : tag)).toLowerCase();
          const label = labelFor($, $el);
          return label ? `${label}${type && type !== "text" ? ` (${type})` : ""}` : "";
        })
        .get(),
      MAX.fields,
    );
    const submit = clean($f.find('button, input[type=submit]').first().text() || $f.find("input[type=submit]").attr("value"), 60);
    const action = clean($f.attr("action"), 120);
    // Never record full action URLs with query strings; only the path, as evidence.
    let actionPath = "";
    try {
      actionPath = action ? new URL(action, pageUrl).pathname : path;
    } catch {
      actionPath = path;
    }
    forms.push({ source: path, action: actionPath, method: clean($f.attr("method") || "get", 10).toLowerCase(), fields, submit });
  });

  const textSample = clean($("main").text() || $("body").text(), MAX.text);

  // Title parts like "Brand | Tagline" or "Page – Brand": prefer the part matching the site's own
  // hostname label (naming only — capability ids never use the domain), else the first part.
  const titleParts = pageTitle.split(/\s[|–—\-:·]\s/).map((s) => s.trim()).filter((s) => s.length > 1 && s.length < 60);
  const hostLabel = new URL(pageUrl).hostname.replace(/^www\./, "").split(".")[0].replace(/[^a-z0-9]/g, "");
  const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const titleName = titleParts.find((p) => hostLabel.length > 2 && (hostLabel.includes(compact(p)) || compact(p).includes(hostLabel))) ?? titleParts[0];
  const businessName = clean(siteName || ldName || titleName || new URL(pageUrl).hostname.replace(/^www\./, ""), 80);

  return {
    page: {
      businessName,
      pageTitle,
      description,
      headings,
      navigation,
      buttons,
      links,
      forms,
      structuredData,
      textSample,
      publishesAgentManifest: false,
    },
    candidatePaths: [...candidatePaths].slice(0, 6),
  };
}

/** Merges evidence from additional same-origin pages into the home-page evidence. */
export function mergePages(base: PageEvidence, extra: PageEvidence[]): PageEvidence {
  const all = [base, ...extra];
  return {
    ...base,
    headings: uniq(all.flatMap((p) => p.headings), MAX.headings * 2),
    navigation: uniq(all.flatMap((p) => p.navigation), MAX.nav),
    buttons: uniq(all.flatMap((p) => p.buttons), MAX.buttons * 2),
    links: all.flatMap((p) => p.links).slice(0, MAX.links * 2),
    forms: all.flatMap((p) => p.forms).slice(0, MAX.forms * 2),
    structuredData: all.flatMap((p) => p.structuredData).slice(0, MAX.ld * 2),
  };
}
