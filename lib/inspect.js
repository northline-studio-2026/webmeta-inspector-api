import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 2_000_000;
const REQUEST_TIMEOUT_MS = 10_000;
const USER_AGENT = "WebMetaInspector/1.0";

export class InspectError extends Error {
  constructor(message, status = 400, code = "bad_request") {
    super(message);
    this.name = "InspectError";
    this.status = status;
    this.code = code;
  }
}

function decodeEntities(value = "") {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .trim();
}

function stripTags(value = "") {
  return decodeEntities(value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
}

function parseAttributes(tag) {
  const attrs = {};
  const attrPattern =
    /([^\s"'`=<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  // Skip the tag name itself.
  const body = tag.replace(/^<\s*[a-zA-Z][^\s/>]*/, "");
  let match;
  while ((match = attrPattern.exec(body)) !== null) {
    const name = match[1].toLowerCase();
    if (name === "/" || name === ">") continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

export function parseHtml(html, baseUrl) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) || null : null;

  let description = null;
  let canonical = null;
  const openGraph = {};
  const twitter = {};

  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttributes(match[0]);
    const key = (attrs.property || attrs.name || "").toLowerCase();
    const content = attrs.content ?? "";
    if (!key || content === "") continue;

    if (key === "description") description = content;
    else if (key.startsWith("og:")) openGraph[key] = content;
    else if (key.startsWith("twitter:")) twitter[key] = content;
  }

  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttributes(match[0]);
    const rels = (attrs.rel || "").toLowerCase().split(/\s+/);
    if (rels.includes("canonical") && attrs.href) {
      try {
        canonical = new URL(attrs.href, baseUrl).href;
      } catch {
        canonical = attrs.href;
      }
      break;
    }
  }

  const h1 = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) =>
    stripTags(m[1]),
  );

  const jsonLd = [];
  for (const match of html.matchAll(
    /<script\b([^>]*)>([\s\S]*?)<\/script>/gi,
  )) {
    const attrs = parseAttributes(`<script${match[1]}>`);
    if ((attrs.type || "").toLowerCase() !== "application/ld+json") continue;
    const raw = match[2].trim();
    if (!raw) continue;
    try {
      jsonLd.push(JSON.parse(raw));
    } catch {
      jsonLd.push({ error: "Invalid JSON-LD", raw: raw.slice(0, 500) });
    }
  }

  return {
    title,
    description,
    canonical,
    openGraph,
    twitter,
    h1Count: h1.length,
    h1,
    jsonLd,
  };
}

function isPrivateIp(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (isIP(ip) === 6) {
    const lower = ip.toLowerCase();
    return (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("::ffff:127.") ||
      lower.startsWith("::ffff:10.") ||
      lower.startsWith("::ffff:192.168.")
    );
  }
  return true;
}

async function assertPublicUrl(url) {
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new InspectError("Only http:// and https:// URLs are supported.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new InspectError("Local and internal URLs are not allowed.");
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) {
      throw new InspectError("Private or reserved IP addresses are not allowed.");
    }
    return;
  }
  let records;
  try {
    records = await lookup(host, { all: true });
  } catch {
    throw new InspectError(`Could not resolve host: ${host}`, 502, "dns_error");
  }
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new InspectError("Host resolves to a private or reserved address.");
  }
}

async function fetchFollowingRedirects(startUrl) {
  let current = new URL(startUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertPublicUrl(current);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        },
      });
    } catch (error) {
      throw new InspectError(
        error?.name === "AbortError"
          ? `Request timed out after ${REQUEST_TIMEOUT_MS} ms: ${current.href}`
          : `Could not fetch URL: ${current.href}`,
        502,
        "fetch_failed",
      );
    } finally {
      clearTimeout(timer);
    }

    const location = response.headers.get("location");
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      await response.body?.cancel().catch(() => {});
      if (hop === MAX_REDIRECTS) {
        throw new InspectError("Too many redirects.", 502, "too_many_redirects");
      }
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current.href };
  }
  throw new InspectError("Too many redirects.", 502, "too_many_redirects");
}

async function readLimitedText(response, maxBytes = MAX_HTML_BYTES) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  const merged = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const slice = chunk.subarray(0, merged.length - offset);
    merged.set(slice, offset);
    offset += slice.byteLength;
    if (offset >= merged.length) break;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

async function checkFile(origin, path) {
  const url = new URL(path, origin).href;
  const started = performance.now();
  try {
    const { response, finalUrl } = await fetchFollowingRedirects(url);
    const result = {
      url,
      finalUrl,
      status: response.status,
      exists: response.status >= 200 && response.status < 400,
      contentType: response.headers.get("content-type"),
      responseTimeMs: Math.round(performance.now() - started),
    };
    await response.body?.cancel().catch(() => {});
    return result;
  } catch (error) {
    return {
      url,
      finalUrl: url,
      status: null,
      exists: false,
      contentType: null,
      responseTimeMs: Math.round(performance.now() - started),
      error: error.message,
    };
  }
}

export function normalizeUrl(input) {
  if (!input || typeof input !== "string") {
    throw new InspectError("Missing required query parameter: url");
  }
  const trimmed = input.trim();
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new InspectError(`Invalid URL: ${input}`);
  }
  if (!url.hostname) throw new InspectError(`Invalid URL: ${input}`);
  return url.href;
}

export async function inspectUrl(input) {
  const requestedUrl = normalizeUrl(input);
  const started = performance.now();
  const { response, finalUrl } = await fetchFollowingRedirects(requestedUrl);
  const contentType = response.headers.get("content-type");
  const isHtml = !contentType || /text\/html|application\/xhtml/i.test(contentType);
  const html = isHtml ? await readLimitedText(response) : "";
  if (!isHtml) await response.body?.cancel().catch(() => {});
  const responseTimeMs = Math.round(performance.now() - started);

  const meta = parseHtml(html, finalUrl);
  const origin = new URL(finalUrl).origin;
  const [robotsTxt, sitemapXml, llmsTxt] = await Promise.all([
    checkFile(origin, "/robots.txt"),
    checkFile(origin, "/sitemap.xml"),
    checkFile(origin, "/llms.txt"),
  ]);

  return {
    ok: response.status >= 200 && response.status < 400,
    url: requestedUrl,
    status: response.status,
    finalUrl,
    redirected: finalUrl !== requestedUrl,
    responseTimeMs,
    contentType,
    seo: {
      title: meta.title,
      description: meta.description,
      canonical: meta.canonical,
      h1Count: meta.h1Count,
      h1: meta.h1,
    },
    openGraph: meta.openGraph,
    twitter: meta.twitter,
    jsonLd: meta.jsonLd,
    files: { robotsTxt, sitemapXml, llmsTxt },
    checkedAt: new Date().toISOString(),
  };
}
