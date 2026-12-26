# LedgerPeer — Devpost submission draft

Ready-to-paste fields for the Open Agentic Web Challenge. Live production HTTPS origins verified with official conformance checks.

## Project Title

LedgerPeer

## Tagline

Two independent agentic sites verify financial and macro claims against SEC, S&P Global and FRED, with cited receipts.

## Links

- Live Site A (Diligence Desk): `https://ledgerpeer-desk.vercel.app`
- Live Site B (FinTruth Peer): `https://fintruth-peer.vercel.app`
- Source code: `<REPOSITORY_URL>`
- Demo video (< 2 minutes): `<VIDEO_URL>`

## Inspiration

Agentic websites are starting to pass claims to each other. Identity and signing can show who said something, but they do not show whether a financial number is true. We checked the community directory `docs/agentic_websites.md` (commit `3655714`, 335 listed sites) and found no site mentioning S&P, FRED, EDGAR, 10-K, earnings, macro, or You.com. LedgerPeer fills that gap with a public verification peer that any agentic site can call.

## What it does

- **Diligence Desk (Origin A)** extracts financial claims from a filing URL, pasted text, or bundled NVDA, MSFT, and TSLA benchmark snapshots.
- Before anything leaves the browser, the **Local Edge Privacy Gate** redacts emails, phone numbers, confidential markers, and named entities from internal notes. Regex runs by default; an optional in-browser WASM NER model can be enabled.
- The visitor approves a **consent card** before Diligence Desk delegates to **FinTruth Peer (Origin B)**. Only the allowlisted `sly_data` fields `company_ticker` and `fiscal_period` are shared.
- **FinTruth Peer** checks the claim against SEC EDGAR filings, S&P Global data surfaced through You.com Finance Research, and FRED macro series. It returns a `VerificationReceipt` marked **Verified**, **Contradicted**, or **Stale**, with citations.
- A demo trap: "NVIDIA Q3 FY2027 total revenue grew +20% YoY" is marked **Contradicted**, because the +20% change in the Q3 FY2027 10-Q is quarter-over-quarter; year-over-year growth was +103%.
- Confirmed results can be exported as an audit dossier, and the export asks for confirmation first.
- FinTruth Peer is a public read-only node. Other agentic sites can integrate it through its action bridge.

## How we built it

- Official Open Agentic Web `runtime/` and `bridge/` from the `agentify-website` skill, unchanged, with HOCON networks compiled by `build_network.mjs`.
- Two separate HTTPS origins, so the delegation is genuinely cross-origin.
- A backend proxy that keeps the You.com API key server-side and uses three tiers: bundled L1 snapshots, a 24-hour L2 cache, and live You.com Extract, Finance Research, and Search fallback.
- `packages/fintruth-receipt`, a zero-dependency library that normalizes evidence, ranks citation authority, detects staleness (>180 days), and flags numeric contradictions.
- Router options: zero-key judge mode, BYOK, Mozilla Otari, and a local Ollama preset.
- Deployment targets: Docker + Caddy on a VPS, or two Vercel projects selected by `SITE_ROLE`.

## Challenges we ran into

- Keeping the visitor's model key and private notes on Origin A while still letting Origin B do useful verification.
- Making review possible without keys: bundled real snapshots give deterministic receipts, while live calls stay rate-limited and budgeted.
- Finance Research deep calls can take minutes, which is awkward for serverless timeouts. Snapshot and cache tiers keep the demo responsive.
- Separating quarter-over-quarter from year-over-year figures, which is exactly the kind of error a citation-backed verifier should catch.

## Accomplishments that we're proud of

- Both origins pass the official `conformance/check_site.mjs` with 0 FAIL and 0 P4 warnings.
- Four automated test layers pass: unit, cross-origin integration, headless-Chrome E2E, and official conformance.
- A reusable public verification peer and receipt library that other agentic sites can adopt.
- Every verdict links to primary sources.

## What we learned

- Cross-origin consent and `sly_data` allowlists are practical privacy tools, not just protocol details.
- Financial verification needs deterministic checks on top of model output: period comparisons, authority tiers, and staleness.
- A zero-key replay path matters for reviewers and for reliability.

## What's next

- Register FinTruth Peer in `docs/agentic_websites.md` so other sites can discover it.
- Add more snapshot companies and explicit period metadata (QoQ vs YoY) to the receipt schema.
- Publish `@ledgerpeer/fintruth-receipt` as a standalone package.
- Add signed receipts so a verdict can be archived with its evidence.

## Built With

- open-agentic-web
- agent-network-protocol
- hocon
- javascript
- node.js
- html
- css
- you.com-api
- you.com-finance-research
- you.com-extract
- sec-edgar
- fred
- mozilla-otari
- transformers.js
- onnx-runtime-web
- ollama
- docker
- caddy
- vercel

## Mozilla Otari feedback

Otari's OpenAI-compatible endpoint made it easy to offer a default router without custom code. It would help to document recommended browser CORS settings and per-origin usage limits for public agentic websites, so site authors can safely offer a hosted demo router without exposing credits.

(If Otari was not actually exercised end to end during the build, adjust this to describe only what was tested.)

## PR snippet for `cognizant-ai-labs/agentic-web` → `docs/agentic_websites.md`

Add these rows to the directory table, matching the existing column format:

```markdown
|https://fintruth-peer.vercel.app/|FinTruth Peer| Public read-only verification node for financial and macro claims. Returns Verified / Contradicted / Stale receipts with SEC EDGAR, S&P Global and FRED citations. Callable by peers through its action bridge.| <TEAM_NAME> | [Link](https://fintruth-peer.vercel.app/fintruth_peer) |
|https://ledgerpeer-desk.vercel.app/|LedgerPeer Diligence Desk| Extracts financial claims from filings, redacts confidential notes locally in the browser, and delegates verification to FinTruth Peer on a separate origin after visitor consent.| <TEAM_NAME> | [Link](https://ledgerpeer-desk.vercel.app/ledgerpeer_desk) |
```

Suggested PR title: `Add FinTruth Peer and LedgerPeer Diligence Desk to agentic websites`

Suggested PR description:

```markdown
Adds two independent origins from the LedgerPeer project:
- FinTruth Peer: a public, read-only financial and macro claim verification node.
- LedgerPeer Diligence Desk: a due-diligence workspace that delegates verification to FinTruth Peer after consent.

Both pass `conformance/check_site.mjs`. Source: <REPOSITORY_URL>
```
