# LedgerPeer — Multi-Layer QA & Conformance Verification Report

- **Generated**: 2026-12-27 (UTC+8)
- **Repository**: `/workspace/agentic-web-hackathon/ledgerpeer/`
- **Node / Chrome**: Node `v24.24.0` · Google Chrome `157.0.8103.78` (headless)
- **Overall Status**: **ALL 4 LAYERS PASS (0 FAIL · 0 P4 WARN)**

---

## Summary Matrix

| Layer | Suite / Command | Passed | Failed | Notes |
| --- | --- | ---: | ---: | --- |
| 1. Unit Tests | `npm run test:unit` (`tests/unit.test.mjs`) | **7** | **0** | `fintruth-receipt` (5 authority tiers, Verified/Contradicted/Stale >180d, schema), `proxy-core` (L1 NVDA/MSFT/TSLA + FRED `5.02%`, L2 TTL, RateLimiter, `User-Agent: LedgerPeer/1.0`, zero secret leak), `privacy-gate.js` (regex, no top-level WASM import, opt-in WASM NER, offline regex fallback) |
| 2. Cross-Origin Integration | `npm run test:integration` (`tests/integration.test.mjs`) | **4** | **0** | CORS `*` on all protocol files on both origins, Site A `links.json` === Site B `#links-json-snippet` 100% identical, `/api/health`, `/api/snapshots`, `/api/extract`, `/api/finance-verify` (NVDA `Contradicted`, MSFT/TSLA `Verified`, FRED `5.02%`), zero API key leakage across HTTP & static files |
| 3. Browser E2E (Headless Chrome) | `npm run test:e2e` (`tests/e2e.test.mjs`) | **2** | **0** | Real Chrome CDP against `8081` & `8082`: zero uncaught exceptions, Site A `#FAF8F4` & Site B `#F3F6F9` themes, SVG logos loaded, NVDA `CONTRADICTED` + MSFT/TSLA `VERIFIED` receipts & citations, Privacy Gate regex redaction & badge, `Local Edge (Ollama)` preset fills `http://127.0.0.1:11434/v1` + `OLLAMA_ORIGINS="*" ollama serve`, Site B snippet matches Site A `links.json` |
| 4. Official Conformance (Site A) | `node conformance/check_site.mjs --local-site --scripted-only http://127.0.0.1:8081` | **26** | **0** | 1 WARN (S2 local HTTP testing only), **0 P4 WARN**, 1 INFO (P2 skipped in `--scripted-only`). `Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.` |
| 4. Official Conformance (Site B) | `node conformance/check_site.mjs --local-site --scripted-only http://127.0.0.1:8082` | **25** | **0** | 1 WARN (S2 local HTTP testing only), **0 P4 WARN**, 2 INFO (P2 skipped in `--scripted-only`; P4 read-only peer). `Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.` |

---

## Key Integrations Verified

1. **Swiss Editorial Dual-Origin UI & Brand Assets**:
   - Copied `ledgerpeer-logo.svg`, `ledgerpeer-favicon.svg`, `ledgerpeer-logo.png`, and `devpost-cover.png` into `sites/diligence-desk/assets/` and `sites/fintruth-peer/assets/`.
   - Site A (`sites/diligence-desk/`): warm paper `#FAF8F4` + deep Oxford navy `#0F2942`, benchmark selector cards highlighting the real NVDA Q3 FY2027 QoQ (+20%) vs YoY (+103%) `CONTRADICTED` case, MSFT & TSLA `VERIFIED` benchmarks, FRED DGS10 `5.02% (2026-12-22)`, `VerificationReceipt` badges + clickable citations, and Cross-Origin Protocol Trace / Security Boundary panel.
   - Site B (`sites/fintruth-peer/`): cool slate `#F3F6F9` + deep emerald `#0D5C4B` protocol header band, standalone verification UI, and copyable `links.json` integration snippet verified 100% identical to Site A's published `sites/diligence-desk/links.json`.
   - `runtime/` and `bridge/` files remain completely untouched.

2. **Site A Local Edge Privacy Gate (In-Browser WASM) & Local Edge (Ollama) Preset**:
   - Implemented in `sites/diligence-desk/privacy-gate.js` with **zero** top-level static WASM import (0 KB extra initial bundle).
   - Default (toggle OFF): 0ms local regex strips emails, phones, confidential markers, codenames, and internal IDs.
   - Opt-in (toggle ON): dynamically loads `https://cdn.jsdelivr.net/npm/@huggingface/transformers@3` on demand to run `Xenova/distilbert-NER` (`dtype: "q8"`), with graceful fallback to enhanced local regex when offline/sandboxed.
   - Displays local redaction badge: `Redacted locally in browser (WASM|Regex): N entities stripped · 0 bytes leaked to Site B`.
   - Added `Local Edge (Ollama)` preset alongside Zero-Key / BYOK / Mozilla Otari, pre-filling `http://127.0.0.1:11434/v1` and showing `OLLAMA_ORIGINS="*" ollama serve`.

---

## Commands to Reproduce

```bash
cd /workspace/agentic-web-hackathon/ledgerpeer

# Run individual layers
npm run test:unit
npm run test:integration
npm run test:e2e
npm run check:conformance

# Run all 4 layers sequentially
npm run test:all
```
