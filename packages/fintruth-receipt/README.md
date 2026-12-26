# @ledgerpeer/fintruth-receipt

Pure ESM, zero-dependency financial & macro fact-verification receipt library used by **LedgerPeer** (Site A Diligence Desk & Site B FinTruth Peer).

## Features
- Normalizes You.com Finance Research, Extract, and Search responses into a standardized `VerificationReceipt` (`fintruth-receipt/v1`).
- Classifies citation authority tiers: `SEC_EDGAR`, `FRED`, `SP_GLOBAL`, `OFFICIAL_IR`, `SECONDARY`.
- Computes filing staleness (`>180 days -> Stale`) from SEC EDGAR URLs, titles, and filing dates.
- Flags numerical contradictions (>8% divergence between claim figures and primary filing figures).

## Usage
```js
import { normalizeReceipt, validateReceipt } from "./index.mjs";

const receipt = normalizeReceipt({
  rawPayload: youcomResponse,
  claim: "NVIDIA FY2026 revenue was $215.938B",
  company: "NVIDIA Corporation",
  ticker: "NVDA",
  fiscal_period: "FY2026 10-K",
  source_mode: "snapshot",
});
console.log(validateReceipt(receipt), receipt.verdict);
```
