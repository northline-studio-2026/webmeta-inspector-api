import assert from "node:assert/strict";
import test from "node:test";
import { normalizeUrl, parseHtml } from "../lib/inspect.js";

test("normalizeUrl adds https:// when the scheme is missing", () => {
  assert.equal(normalizeUrl("example.com"), "https://example.com/");
});

test("normalizeUrl rejects a missing URL", () => {
  assert.throws(() => normalizeUrl(""), /Missing required/);
});

test("parseHtml extracts SEO, social, H1 and JSON-LD data", () => {
  const html = `
    <html><head>
      <title>Example &amp; Co</title>
      <meta name="description" content="A useful example.">
      <link rel="canonical" href="/home">
      <meta property="og:title" content="Example OG">
      <meta name="twitter:card" content="summary">
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Organization","name":"Example"}
      </script>
    </head><body><h1>Hello <span>world</span></h1><h1>Again</h1></body></html>`;

  const result = parseHtml(html, "https://example.com/page");
  assert.equal(result.title, "Example & Co");
  assert.equal(result.description, "A useful example.");
  assert.equal(result.canonical, "https://example.com/home");
  assert.equal(result.openGraph["og:title"], "Example OG");
  assert.equal(result.twitter["twitter:card"], "summary");
  assert.equal(result.h1Count, 2);
  assert.deepEqual(result.h1, ["Hello world", "Again"]);
  assert.equal(result.jsonLd[0]["@type"], "Organization");
});
