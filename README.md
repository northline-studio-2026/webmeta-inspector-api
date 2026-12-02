# WebMeta & AI-Readiness Inspector API

A small, dependency-free Node.js API that inspects any public website URL and
returns clean, structured JSON: HTTP status and redirects, response time, core
SEO and social metadata, parsed JSON-LD structured data, and technical /
AI-readiness file checks for `/robots.txt`, `/sitemap.xml`, and `/llms.txt`.

Built for free deployment on [Vercel](https://vercel.com). It also runs locally
with plain Node.js 18 or newer — there are no packages to install.

## Demo

Open `/` on the deployed site (or `http://localhost:3000` locally) for a simple
demo page. Enter a URL and the page calls the API and prints the JSON result.

## API

### `GET /api/inspect?url=<website>`

```bash
curl "https://your-deployment.vercel.app/api/inspect?url=https://example.com"
```

The `url` parameter may omit the scheme (`url=example.com` is treated as
`https://example.com`). Only public `http://` and `https://` URLs are accepted;
local, private, and reserved addresses are rejected.

### Example response

```json
{
  "ok": true,
  "url": "https://example.com/",
  "status": 200,
  "finalUrl": "https://example.com/",
  "redirected": false,
  "responseTimeMs": 184,
  "contentType": "text/html; charset=utf-8",
  "seo": {
    "title": "Example Domain",
    "description": null,
    "canonical": null,
    "h1Count": 0,
    "h1": []
  },
  "openGraph": {},
  "twitter": {},
  "jsonLd": [],
  "files": {
    "robotsTxt": {
      "url": "https://example.com/robots.txt",
      "finalUrl": "https://example.com/robots.txt",
      "status": 404,
      "exists": false,
      "contentType": "text/html; charset=utf-8",
      "responseTimeMs": 92
    },
    "sitemapXml": {
      "url": "https://example.com/sitemap.xml",
      "finalUrl": "https://example.com/sitemap.xml",
      "status": 404,
      "exists": false,
      "contentType": "text/html; charset=utf-8",
      "responseTimeMs": 88
    },
    "llmsTxt": {
      "url": "https://example.com/llms.txt",
      "finalUrl": "https://example.com/llms.txt",
      "status": 404,
      "exists": false,
      "contentType": "text/html; charset=utf-8",
      "responseTimeMs": 90
    }
  },
  "checkedAt": "2026-12-02T12:55:24.000Z"
}
```

Values such as `responseTimeMs` and `checkedAt` vary per request. On a site
with metadata, `seo.description`, `seo.canonical`, `openGraph`, `twitter`, and
`jsonLd` are populated with the values parsed from the page.

### Response fields

| Field | Description |
| --- | --- |
| `ok` | `true` when the final HTTP status is 200–399 |
| `url` | Normalized requested URL |
| `status` | Final HTTP status code after redirects |
| `finalUrl` | URL after following up to 5 redirects |
| `redirected` | Whether `finalUrl` differs from `url` |
| `responseTimeMs` | Time to fetch the page (including redirects), in ms |
| `contentType` | `Content-Type` header of the final response |
| `seo` | `title`, `description`, `canonical`, `h1Count`, and `h1` texts |
| `openGraph` | All `og:*` meta tags, keyed by property |
| `twitter` | All `twitter:*` meta tags, keyed by name |
| `jsonLd` | Every parsed `application/ld+json` object on the page |
| `files` | Status checks for `robotsTxt`, `sitemapXml`, and `llmsTxt` |
| `checkedAt` | ISO 8601 timestamp of the inspection |

Each entry in `files` contains `url`, `finalUrl`, `status`, `exists`,
`contentType`, and `responseTimeMs`. `exists` is `true` for HTTP 200–399.

### Errors

Errors return structured JSON with a matching HTTP status code:

```json
{
  "ok": false,
  "error": {
    "code": "bad_request",
    "message": "Missing required query parameter: url"
  }
}
```

- `400` — missing/invalid URL, unsupported scheme, or a local/private address
- `405` — method other than `GET` (or `OPTIONS`)
- `502` — the target site could not be resolved, fetched, or redirected safely

CORS is enabled (`Access-Control-Allow-Origin: *`), so the API can be called
directly from browser JavaScript on any origin.

## Run locally

Requires Node.js 18 or newer. No dependencies, so no install step:

```bash
npm start
# WebMeta Inspector running at http://localhost:3000
```

Then open <http://localhost:3000> or call the API:

```bash
curl "http://localhost:3000/api/inspect?url=https://example.com"
curl "http://localhost:3000/api/inspect?url=https://github.com"
```

Run the unit tests (HTML/metadata parsing, no network needed):

```bash
npm test
```

## Deploy to Vercel (free)

1. Push this repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Keep the default settings — no build command or environment variables are
   needed. `vercel.json` already configures the API function and CORS headers.
4. Deploy. The demo page is served at `/` and the API at `/api/inspect`.

Alternatively, with the Vercel CLI:

```bash
npx vercel --prod
```

## Project structure

```text
api/inspect.js       Vercel serverless handler for GET /api/inspect (CORS, errors)
lib/inspect.js       Core inspection logic (fetch, redirects, parsing, file checks)
public/index.html    Demo page served at /
server.js            Local Node.js server (demo page + API + /health)
test/inspect.test.js Unit tests for URL normalization and HTML parsing
vercel.json          Vercel function and CORS header configuration
openapi.json         OpenAPI 3.0 specification for the API
```

## Notes and limits

- Redirects are followed manually (maximum 5) so every hop can be checked
  against local/private addresses before it is fetched.
- HTML parsing reads at most 2 MB of the page; each request times out after
  10 seconds.
- Invalid JSON-LD blocks are reported as
  `{ "error": "Invalid JSON-LD", "raw": "…" }` instead of failing the request.
- This is a public inspection utility: add rate limiting or authentication at
  your hosting layer before exposing it to heavy or untrusted traffic.

## License

MIT
