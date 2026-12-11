# AI-500 Brand & Agent-Readiness Atlas

> **I tested 500+ AI & YC startups to see if AI agents can read their sites. Only 70% pass. (+ atlas & fix roadmap)**

Empirical benchmark and interactive static atlas comparing naive raw HTTP (`curl`) retrieval against **Context.dev** (`/v1/web/scrape` + `/v1/brand/retrieve`) across **540** curated AI, YC, and modern developer-tool startups.

## Headline Results (540 / 540 Audited Startups)

- **Pass Rate (Score >= 65 / Grade A–B):** **70.4%** (380 / 540) · Median score: **77 / 100** · Mean: **70.0 / 100**
- **`/llms.txt` Adoption:** **54.6%** (295 / 540) · `/llms-full.txt`: **17.4%** (94 / 540)
- **`Accept: text/markdown` Negotiation:** **29.4%** (159 / 540)
- **Raw HTTP vs Context.dev Survival:** **73.9%** raw HTTP success (**10.9%** Cloudflare/WAF blocked, **10.2%** timeout/error, **3.3%** empty JS shell) vs **92.4%** **Context.dev** extraction success (**106** blocked/SPA/failed sites recovered)
- **Brand DNA Resolved:** **97.2%** (525 / 540; SVG/logo resolved: **96.9%**)

## Architecture

- `data/domains-500.json` — Curated, deduplicated, normalized catalog of **540** AI / YC / DevTools startup hostnames.
- `data/audit-500.json` & `data/summary-stats.json` — Full 540-startup benchmark dataset and machine-readable aggregate stats.
- `src/audit/` — Zero-dependency Node.js audit pipeline (`ssrf.mjs`, `raw-probe.mjs`, `contextdev.mjs`, `scoring.mjs`, `runner.mjs`, `cli.mjs`).
- `web/` — Static JSON-backed interactive Atlas web app (**0 runtime API calls**).
- `docs/ai-agent-discoverability-roadmap.md` — Data-backed founder playbook (auto-generated via `npm run build:roadmap`).
- `scripts/` — Catalog builder/validator, Playwright HTML-to-PNG visual renderer, headless Edge verifier, and compliance checker.

## Commands

```bash
npm test                     # Run deterministic unit + domain catalog tests (70/70)
npm run validate:domains     # Validate >= 500 unique normalized hostnames (540/540)
npm run audit:dry-run        # Run <= 5 domain calibration (requires CONTEXT_DEV_API_KEY)
npm run build:atlas          # Rebuild data/summary-stats.json + web/data/atlas-data.json
npm run build:roadmap        # Regenerate docs/ai-agent-discoverability-roadmap.md
npm run render:visuals       # Render 1600x900 Hero Banner + 3840x2160 4K Poster
```

## Disclosure

Built for the **Context.dev** challenge. API credits provided by **Context.dev**. Licensed under MIT.
