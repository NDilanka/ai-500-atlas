# AI-Agent Discoverability Roadmap (2026 Engineering Playbook)

> **Headline Framing:** *I tested 500+ AI & YC startups to see if AI agents can read their sites. Only 70% pass. (+ atlas & fix roadmap)*
> **Dataset Scope:** Full AI-500 Batch (540 / 540 domains)
> **Generated:** 2026-12-11T08:07:02.862Z
> **Verification Engine:** Raw HTTP GET (`curl` baseline) vs **Context.dev** (`/v1/web/scrape` + `/v1/brand/retrieve`)

---

## 1. Empirical Baseline Summary

| Metric | Measured Value | Notes |
|---|---:|---|
| **Catalog Size** | 540 domains | Deduplicated AI / YC / DevTools startups |
| **Audited Sample** | 540 domains | Full batch completed |
| **Pass Rate (Score >= 65 / A–B)** | **70.4%** (380/540) | Median score: **77/100** · Mean: **70/100** |
| **`/llms.txt` Adoption** | **54.6%** (295/540) | `/llms-full.txt`: **17.4%** |
| **`Accept: text/markdown` Negotiation** | **29.4%** (159/540) | Native agent-friendly markdown response |
| **Raw HTTP Block / Failure Rate** | **10.9%** blocked | Context.dev Extraction Success: **92.4%** |
| **Brand DNA Resolved (Context.dev)** | **97.2%** (525/540) | Logo + palette tokens resolved |
| **Measured Context.dev Cost** | **10.66 credits/domain** | Projected 500-domain batch: **5330 credits** (~11 min) |

### Featured Audited Startups (Spotlight)

| Company | Score (Grade) | Raw HTTP | Raw -> Context.dev Words | `/llms.txt` | Brand DNA Palette |
|---|---:|---|---:|---|---|
| Airbyte (`airbyte.com`) | 100/100 (A) | 200 | 3608w -> 1797w | Yes | #695EDF, #000000, #FFFFFF |
| Mem0 (`mem0.ai`) | 100/100 (A) | 200 | 2038w -> 1100w | Yes | #207E4F, #C9B2F9, #645C84 |
| Zep (`zep.ai`) | 100/100 (A) | 200 | 1077w -> 1265w | Yes | #4424AC, #8837A0, #E5D4EA |
| Docsumo (`docsumo.com`) | 51/100 (C) | 200 (Blocked) | 4296w -> 4041w | Yes | #4D61FC, #FAFAF7, #6C7482 |
| Leonardo.AI (`leonardo.ai`) | 40/100 (D) | 403 (Blocked) | 3w -> 3740w | Yes | #03E65B, #7C7C7C, #090909 |
| Trae (`trae.ai`) | 57/100 (C) | 200 | 13w -> 1753w | No | #32F08C, #1C8454, #0C0F0E |
| Tempo Labs (`tempolabs.ai`) | 58/100 (C) | 200 | 4w -> 1089w | No | #848484, #111111, #CFCFCF |
| Inflection AI (`inflection.ai`) | 78/100 (B) | 200 | 483w -> 514w | No | #999999, #FBF3EB, #7C7474 |
| Reka AI (`reka.ai`) | 77/100 (B) | 200 | 606w -> 763w | No | #93948F, #2D2D2D, #F2F0EC |
| Windsurf (`windsurf.com`) | 77/100 (B) | 200 | 1897w -> 1900w | No | #317CFF, #040404, #848488 |
| Bland AI (`bland.ai`) | 100/100 (A) | 200 | 2385w -> 2412w | Yes | #6C2A2D, #FFFDF5, #CB051C |
| Fireflies.ai (`fireflies.ai`) | 100/100 (A) | 200 | 1463w -> 1618w | Yes | #7A5AF8, #C63E90, #D494CC |

---

## 2. Ranked Failure Modes Observed

| Rank | Tag | Failure Mode | Frequency |
|---:|---|---|---:|
| 1 | `no-llms-full-txt` | Missing /llms-full.txt bundle | 446 / 540 (82.6%) |
| 2 | `no-markdown-negotiation` | No Accept: text/markdown support | 381 / 540 (70.6%) |
| 3 | `no-llms-txt` | Missing /llms.txt index | 245 / 540 (45.4%) |
| 4 | `missing-json-ld` | Missing valid JSON-LD schema | 237 / 540 (43.9%) |
| 5 | `missing-og-metadata` | Incomplete OpenGraph/canonical tags | 174 / 540 (32.2%) |
| 6 | `weak-heading-structure` | Weak semantic heading hierarchy | 60 / 540 (11.1%) |
| 7 | `cloudflare-or-bot-block` | Cloudflare or anti-bot block (403/429/503) | 59 / 540 (10.9%) |
| 8 | `raw-http-timeout` | Raw HTTP fetch timed out or errored | 55 / 540 (10.2%) |
| 9 | `empty-js-shell` | Empty JS/SPA shell trap | 18 / 540 (3.3%) |
| 10 | `brand-dna-incomplete` | Incomplete Brand DNA tokens | 17 / 540 (3.1%) |
| 11 | `robots-ai-blocked` | robots.txt blocks major AI crawlers | 17 / 540 (3.1%) |

---

## 3. Prioritized Founder Remediation Roadmap

### P0 — Fix Retrieval Walls & Publish `/llms.txt` (Day 1, < 30 minutes)

1. **Publish `/llms.txt` and `/llms-full.txt` at your root domain (`no-llms-txt`, `no-llms-full-txt`):**
   AI coding agents check `/llms.txt` before crawling deep HTML trees. Return `Content-Type: text/markdown; charset=utf-8` (never an HTML 404 fallback page).
   ```markdown
   # Acme AI

   > One-sentence summary of what your product does, who it is for, and core pricing model.

   ## Docs & Quickstart
   - [Quickstart](https://acme.ai/docs/quickstart): 5-minute SDK install and auth flow
   - [API Reference](https://acme.ai/docs/api): REST endpoints, rate limits, and error codes
   - [Pricing](https://acme.ai/pricing): Starter, Pro, and Enterprise tiers with exact limits

   ## Full Context
   - [Complete Docs Bundle](https://acme.ai/llms-full.txt)
   ```

2. **Unblock Public Docs & Pricing from Blanket WAF Challenges (`cloudflare-or-bot-block`, `robots-ai-blocked`):**
   When raw HTTP returns `403 Just a moment...`, naive agent fetchers fail completely (0–16 visible characters). Keep WAF challenges on auth/checkout routes while exempting `/llms.txt`, `/llms-full.txt`, `/docs/*`, and `/pricing`, and explicitly allow `GPTBot`, `ClaudeBot`, `OAI-SearchBot`, and `PerplexityBot` in `/robots.txt`.

3. **Eliminate Empty SPA/JS Shells on Primary Routes (`empty-js-shell`):**
   Ensure `/`, `/pricing`, and `/docs` render >= 180 meaningful words in initial SSR/SSG HTML before client hydration runs.

---

### P1 — Content Negotiation & Machine-Readable Semantics (Day 2, ~1 hour)

4. **Support `Accept: text/markdown` Negotiation (`no-markdown-negotiation`):**
   Serve clean Markdown with `Vary: Accept` whenever an agent sends `Accept: text/markdown`. This cuts token consumption by 90–99% compared to raw DOM HTML.
   ```ts
   export function middleware(req: Request) {
     const accept = req.headers.get("accept") ?? "";
     if (accept.includes("text/markdown")) {
       return new Response(PREBUILT_MARKDOWN_FOR_PATH, {
         headers: { "Content-Type": "text/markdown; charset=utf-8", "Vary": "Accept" },
       });
     }
   }
   ```

5. **Embed Valid `application/ld+json` & Canonical OpenGraph (`missing-json-ld`, `missing-og-metadata`):**
   Include valid JSON-LD (`Organization` + `SoftwareApplication` + `Offer` pricing schema) plus `og:title`, `og:description`, `og:image`, and `<link rel="canonical">`.

---

### P2 — Brand DNA & Agent UI Consistency (Week 1)

6. **Expose Clean Brand DNA Tokens (`brand-dna-incomplete`):**
   Publish an SVG logo on light/dark backgrounds, explicit `<meta name="theme-color">`, and consistent CSS custom properties / `@font-face` declarations so tools like **Context.dev** `/v1/brand/retrieve` resolve accurate palette, typography, and identity tokens without guesswork.

---

## 4. Reproducing & Regenerating This Report

```bash
# 1. Validate >= 500 unique normalized domains
npm run validate:domains

# 2. Run dry-run calibration (<= 5 domains) or full batch with budget guard
node src/audit/cli.mjs --limit 5 --max-credits 60 --out data/dry-run-sample.json

# 3. Rebuild machine-readable summary-stats.json, static web atlas JSON, and this roadmap
npm run build:atlas
npm run build:roadmap
```
