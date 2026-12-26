# LedgerPeer

**Cross-origin financial and macro fact verification for the Open Agentic Web.**

LedgerPeer is two independent agentic websites that work together:

- **Site A · Diligence Desk** (`sites/diligence-desk`, network `ledgerpeer_desk`) extracts financial claims from filings, pasted text, or bundled benchmark snapshots, redacts confidential entities locally in the browser, and asks the visitor for consent before delegating verification.
- **Site B · FinTruth Peer** (`sites/fintruth-peer`, network `fintruth_peer`) is a public, read-only verification node. It checks a claim against SEC EDGAR filings, S&P Global data surfaced by You.com Finance Research, and FRED macro series, then returns a `VerificationReceipt` (`Verified` / `Contradicted` / `Stale`) with primary-source citations.

Any other Open Agentic Web site can call FinTruth Peer through its action bridge. LedgerPeer is an entry for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/) and implements MVP Profile 0.3 from [`cognizant-ai-labs/agentic-web`](https://github.com/cognizant-ai-labs/agentic-web).

## Why this exists: a gap in the public directory

In the community directory `docs/agentic_websites.md` at commit `3655714` (2026-12-26), 335 sites were listed. A case-insensitive search of that file found:

| Term | Listed sites matching |
| --- | ---: |
| `S&P` | 0 |
| `FRED` | 0 |
| `EDGAR` | 0 |
| `10-K` | 0 |
| `earnings` | 0 |
| `macro` | 0 |
| `You.com` | 0 |

One listed site mentions a Ministry of Finance in a sovereign-debt context. None offers primary-source verification of company financial or macro claims. Most listed sites focus on identity, trust, signing, directories, or general consumer workflows. LedgerPeer adds a reusable public verification peer for financial facts, where a wrong number is easy to state and expensive to trust.

## Architecture

```text
 Browser (visitor)
 ┌──────────────────────────────────────────┐        consent card        ┌──────────────────────────────────────────┐
 │ ORIGIN A · Diligence Desk                │ ─────────────────────────▶ │ ORIGIN B · FinTruth Peer                 │
 │  ledgerpeer_desk                         │   cross-origin delegation  │  fintruth_peer (read-only)               │
 │                                          │   sly_data allowlist:      │                                          │
 │  • claim extraction                      │   company_ticker,          │  • verify_claim                          │
 │  • Local Edge Privacy Gate (regex,       │   fiscal_period            │  • check_source_authority                │
 │    optional in-browser WASM NER)         │ ◀───────────────────────── │  • bridge open to any caller origin      │
 │  • consent + audit dossier (confirmed)   │   VerificationReceipt      │                                          │
 └───────────────────┬──────────────────────┘                            └───────────────────┬──────────────────────┘
                     │ same-origin /api/*                                                     │ same-origin /api/*
                     ▼                                                                        ▼
        ┌─────────────────────────────────────────────────────────────────────────────────────────────┐
        │ Backend proxy (key stays server-side)                                                        │
        │  L1 bundled snapshots (NVDA, MSFT, TSLA)  →  L2 24h cache  →  L3 live You.com                 │
        │  You.com Extract · You.com Finance Research (SEC EDGAR, S&P Global, FRED) · Search fallback    │
        │  per-IP rate limit + global daily live-call budget                                            │
        └─────────────────────────────────────────────────────────────────────────────────────────────┘
```

Protocol pieces reused unchanged from the official reference runtime:

- `runtime/` and `bridge/` copied from the official `agentify-website` skill.
- `agent-manifest.json` with `allowed_peers` and a closed `peer_policy` on Site A.
- HOCON networks compiled to `.network.json` by the official `build_network.mjs` (vendored in `scripts/vendor/`).
- `links.json` published in the official example format: `{ "version": 1, "networks": { "<network>": {} } }`.

Privacy boundaries:

- The visitor's LLM key (BYOK, Mozilla Otari, or local Ollama) stays in the calling browser.
- Only allowlisted `sly_data` fields cross origins.
- The You.com API key is read only by the backend from `YOUCOM_API_KEY`.
- Irreversible dossier export requires the visitor to confirm a dialog.

## Repository layout

```text
sites/diligence-desk/        Site A static agentic website
sites/fintruth-peer/         Site B static agentic website
snapshots/                   L1 benchmark snapshots (NVDA, MSFT, TSLA) + index.json
shared/proxy-core/           Cache store, rate limiter, You.com client
packages/fintruth-receipt/   Reusable zero-dependency receipt library
server/dev-dual-origin.mjs   Local dev: Site A on :8081, Site B on :8082
server/prod-server.mjs       Production: one origin per process (SITE_ROLE=desk|peer)
server/origin-handler.mjs    Shared static + API handler (Node server and Vercel)
api/                         Vercel serverless functions
scripts/configure-origins.mjs  Rewrite cross-origin references for deployment
scripts/build-networks.mjs   Compile HOCON networks
scripts/run-conformance.sh   Run the official conformance checker on both sites
vendor/agentic-web/          Official conformance checker + runtime (Apache-2.0, see its LICENSE)
tests/                       Unit, integration, and headless-Chrome E2E tests
docs/                        QA report and Devpost submission draft
deploy/Caddyfile.example     Two HTTPS origins behind Caddy
```

## Quickstart (local)

Requires Node.js 22+ and Google Chrome for E2E and conformance checks.

```bash
npm run build          # compile both HOCON networks
npm run dev            # Site A http://127.0.0.1:8081 · Site B http://127.0.0.1:8082
npm run test:all       # unit + integration + E2E + official conformance
```

Zero-key judge mode works without any API key because the L1 snapshots are bundled. To enable live You.com calls, export `YOUCOM_API_KEY` in the backend environment. Never put it in frontend files.

## Configure the two origins

The committed defaults are the local origins. Before deploying, point the sites at their public origins:

```bash
node scripts/configure-origins.mjs \
  --site-a https://ledgerpeer-desk.example.com \
  --site-b https://fintruth-peer.example.com

# switch back for local development and tests
node scripts/configure-origins.mjs --site-a http://127.0.0.1:8081 --site-b http://127.0.0.1:8082

node scripts/configure-origins.mjs --show
```

The script updates Site A `app.js`, `site-actions.js`, `index.html`, `agent-manifest.json`, `ledgerpeer_desk.hocon`, and `bridge/bridge-actions.js`, plus Site B `index.html`. It then runs `npm run build` and checks that no stale origin remains. The local Ollama preset (`http://127.0.0.1:11434/v1`) is left alone.

## Deploy: VPS + Caddy (Docker)

```bash
docker build -t ledgerpeer .
docker run -d --name ledgerpeer-desk -e SITE_ROLE=desk -e YOUCOM_API_KEY -p 127.0.0.1:8081:8080 ledgerpeer
docker run -d --name ledgerpeer-peer -e SITE_ROLE=peer -e YOUCOM_API_KEY -p 127.0.0.1:8082:8080 ledgerpeer
caddy run --config deploy/Caddyfile.example
```

Without Docker:

```bash
SITE_ROLE=desk PORT=8081 node server/prod-server.mjs
SITE_ROLE=peer PORT=8082 node server/prod-server.mjs
```

The production server listens on `0.0.0.0:${PORT:-8080}` and sends `Access-Control-Allow-Origin: *` on `/api/*` and on the public protocol files.

## Deploy: Vercel (two projects)

1. Import this repository twice as two Vercel projects.
2. Project "desk": set `SITE_ROLE=desk`. Project "peer": set `SITE_ROLE=peer`.
3. Optionally set `YOUCOM_API_KEY` on both projects for live calls.
4. Run `configure-origins` with the two resulting `*.vercel.app` origins, commit, and redeploy both.

`vercel.json` builds `public/` from the site selected by `SITE_ROLE`, routes `/api/*` to the serverless functions in `api/`, and adds CORS headers to protocol files. Live Finance Research calls can take minutes, so a long-running Node host is the safer choice for live deep research. Snapshot mode does not depend on upstream latency.

## API

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/health` | GET | Role, snapshot availability, whether a backend key is configured (boolean only) |
| `/api/snapshots` | GET | L1 benchmark snapshot catalog |
| `/api/extract` | GET, POST | Extract claims from a filing URL, pasted text, or snapshot ticker |
| `/api/finance-verify` | GET, POST | Verify a claim and return a `VerificationReceipt` |

## You.com integration

- **Extract** turns filing pages or PDFs into clean text that claim extraction can use.
- **Finance Research** supplies evidence from SEC EDGAR filings, S&P Global data, and macro sources such as FRED.
- **Search** is the fallback when Finance Research is unavailable.
- Responses are normalized by `packages/fintruth-receipt`.
- The backend sends `User-Agent: LedgerPeer/1.0`, caches live results for 24 hours, rate-limits per IP, and stops live calls when the daily budget is exhausted. Snapshot mode keeps working after that.

## `packages/fintruth-receipt`

A zero-dependency ESM library that any verification peer can reuse.

```js
import { normalizeReceipt, validateReceipt, classifyAuthority } from "./packages/fintruth-receipt/index.mjs";

const receipt = normalizeReceipt({
  rawPayload: youcomFinanceResearchResponse,
  claim: "NVIDIA Q3 FY2027 total revenue grew +20% YoY.",
  company: "NVIDIA Corporation",
  ticker: "NVDA",
  fiscal_period: "Q3 FY2027 10-Q",
  source_mode: "snapshot",
});

console.log(receipt.verdict);          // "Contradicted" (the +20% figure is quarter-over-quarter)
console.log(validateReceipt(receipt)); // schema check
console.log(classifyAuthority("https://www.sec.gov/Archives/edgar/data/1045810/..."));
```

It classifies citations into `SEC_EDGAR`, `FRED`, `SP_GLOBAL`, `OFFICIAL_IR`, and `SECONDARY`; marks evidence older than 180 days as `Stale`; and flags numeric divergence between a claim and the cited filing. The receipt schema is in `packages/fintruth-receipt/schema.json`.

## QA and conformance

`npm run test:all` runs four layers:

| Layer | Command | What it covers |
| --- | --- | --- |
| Unit | `npm run test:unit` | Receipt verdicts, authority tiers, staleness, cache, rate limiting, privacy gate |
| Integration | `npm run test:integration` | CORS on both origins, `links.json` consistency, API routes, no key leakage |
| E2E | `npm run test:e2e` | Headless Chrome flows on both sites, receipts, privacy badge, router presets |
| Conformance | `npm run check:conformance` | Official `check_site.mjs --local-site` on both origins |

Details are in [`docs/qa-report.md`](docs/qa-report.md). Local HTTP produces the expected S2 warning; HTTPS deployments should be rechecked without `--local-site`.

## License

MIT. See [`LICENSE`](LICENSE). Vendored files under `vendor/agentic-web/`, `scripts/vendor/`, `scripts/templates/`, and each site's `runtime/` come from `cognizant-ai-labs/agentic-web` and remain under the Apache License 2.0.
