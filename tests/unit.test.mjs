import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  classifyAuthority,
  computeStaleness,
  evaluateVerdict,
  normalizeCitations,
  normalizeReceipt,
  validateReceipt,
} from "../packages/fintruth-receipt/index.mjs";
import { CacheStore, normalizeFredDgs10 } from "../shared/proxy-core/cache-store.mjs";
import { RateLimiter } from "../shared/proxy-core/rate-limiter.mjs";
import { YouComProxyClient } from "../shared/proxy-core/youcom-client.mjs";
import {
  redactWithRegex,
  runPrivacyGate,
  resetWasmPipelineCache,
} from "../sites/diligence-desk/privacy-gate.js";

test("fintruth-receipt: classifies all 5 citation authority tiers", () => {
  assert.deepEqual(
    classifyAuthority("https://www.sec.gov/Archives/edgar/data/1045810/nvda-20261025.htm"),
    { authority: "SEC_EDGAR", is_primary: true },
  );
  assert.deepEqual(
    classifyAuthority("https://fred.stlouisfed.org/series/DGS10"),
    { authority: "FRED", is_primary: true },
  );
  assert.deepEqual(
    classifyAuthority("https://www.spglobal.com/marketintelligence/en/"),
    { authority: "SP_GLOBAL", is_primary: true },
  );
  assert.deepEqual(
    classifyAuthority("https://investor.nvidia.com/financial-info/sec-filings"),
    { authority: "OFFICIAL_IR", is_primary: true },
  );
  assert.deepEqual(
    classifyAuthority("https://example-blog.com/nvda-rumors"),
    { authority: "SECONDARY", is_primary: false },
  );
});

test("fintruth-receipt: detects Stale (>180d) vs Fresh (<=180d) filings", () => {
  const ref = new Date("2026-12-27T00:00:00Z");
  const stale = computeStaleness({
    citations: [{ url: "https://www.sec.gov/Archives/edgar/data/1/old-20260101.htm", filed_date: "2026-01-01" }],
    referenceDate: ref,
    maxAgeDays: 180,
  });
  assert.equal(stale.is_stale, true);
  assert.ok(stale.age_days > 180);

  const fresh = computeStaleness({
    citations: [{ url: "https://www.sec.gov/Archives/edgar/data/1/new-20261025.htm", filed_date: "2026-10-25" }],
    referenceDate: ref,
    maxAgeDays: 180,
  });
  assert.equal(fresh.is_stale, false);
  assert.ok(fresh.age_days <= 180);
});

test("fintruth-receipt: emits Verified, Contradicted, and Stale receipts passing schema validation", () => {
  const ref = new Date("2026-12-27T00:00:00Z");

  // Verified
  const verified = normalizeReceipt({
    rawPayload: {
      output: {
        content: "NVIDIA FY2026 total revenue was $215.938bn and Data Center revenue was $193.737bn (Form 10-K, filed 2026-10-25).",
        sources: [{ url: "https://www.sec.gov/Archives/edgar/data/1045810/nvda-20261025.htm", title: "nvda-20261025" }],
      },
    },
    claim: "NVIDIA FY2026 total revenue was $215.938bn.",
    company: "NVIDIA Corporation",
    ticker: "NVDA",
    fiscal_period: "FY2026 10-K",
    source_mode: "snapshot",
    referenceDate: ref,
  });
  assert.equal(verified.verdict, "Verified");
  assert.equal(validateReceipt(verified).valid, true);

  // Contradicted (>8% numeric mismatch)
  const contradicted = normalizeReceipt({
    rawPayload: {
      output: {
        content: "Tesla FY2025 energy generation and storage revenue was $12.771bn vs automotive revenue $69.526bn.",
        sources: [{ url: "https://www.sec.gov/Archives/edgar/data/1318605/tsla-20260930.htm", title: "tsla-20260930" }],
      },
    },
    claim: "Tesla FY2025 energy generation and storage revenue was $95.0bn.",
    company: "Tesla, Inc.",
    ticker: "TSLA",
    fiscal_period: "FY2025 10-K",
    source_mode: "snapshot",
    referenceDate: ref,
  });
  assert.equal(contradicted.verdict, "Contradicted");
  assert.equal(validateReceipt(contradicted).valid, true);

  // Stale (>180d)
  const stale = normalizeReceipt({
    rawPayload: {
      output: {
        content: "Legacy revenue was $50.0bn in 2024.",
        sources: [{ url: "https://www.sec.gov/Archives/edgar/data/999/old-20241231.htm", title: "old-20241231" }],
      },
    },
    claim: "Legacy revenue was $50.0bn.",
    company: "Legacy Corp",
    ticker: "LGCY",
    fiscal_period: "FY2024 10-K",
    source_mode: "live",
    referenceDate: ref,
  });
  assert.equal(stale.verdict, "Stale");
  assert.equal(validateReceipt(stale).valid, true);

  // No primary citations -> Stale low-confidence
  const secondaryOnly = evaluateVerdict({
    claim: "Revenue was $10bn.",
    evidence: "Revenue was $10bn.",
    citations: normalizeCitations([{ url: "https://random-blog.example/post", title: "Blog" }], ref),
    staleness: { is_stale: false },
  });
  assert.equal(secondaryOnly.verdict, "Stale");
});

test("proxy-core CacheStore: L1 snapshots (NVDA/MSFT/TSLA), FRED 5.02% normalization, and L2 TTL", async () => {
  const tmpCache = path.join(os.tmpdir(), `ledgerpeer-unit-l2-${Date.now()}.json`);
  const store = new CacheStore({ cacheFile: tmpCache, ttlMs: 100 });

  const list = store.listSnapshots();
  assert.equal(list.length, 3);
  for (const ticker of ["NVDA", "MSFT", "TSLA"]) {
    const item = list.find((s) => s.ticker === ticker);
    assert.ok(item, `Missing ${ticker} snapshot`);
    assert.equal(item.available, true, `${ticker} snapshot file should be available`);
    assert.match(item.fred_dgs10_benchmark, /5.02%/);
  }

  // FRED 5.04% -> 5.02% (2026-12-22) normalization
  const norm = normalizeFredDgs10({
    output: { content: "10Y Treasury stood at 5.04% on Dec 24, 2026." },
  });
  assert.match(norm.output.content, /5.02%/);
  assert.match(norm.output.content, /2026-12-22/);
  assert.doesNotMatch(norm.output.content, /5.04%/);

  // L2 cache hit, miss, and TTL expiry
  const key = CacheStore.makeKey("test", { a: 1 });
  assert.equal(store.getL2(key), null);
  store.setL2(key, { hello: "world" }, 40);
  assert.deepEqual(store.getL2(key), { hello: "world" });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(store.getL2(key), null);

  if (fs.existsSync(tmpCache)) fs.unlinkSync(tmpCache);
});

test("proxy-core RateLimiter: enforces per-IP minute, per-IP day, and global daily circuit breaker", () => {
  const baseNow = Date.parse("2026-12-27T10:00:00Z");
  const rl = new RateLimiter({ perIpPerMinute: 2, perIpPerDay: 3, globalDailyLiveCap: 4 });

  assert.equal(rl.consumeLive("1.1.1.1", baseNow).allowed, true);
  assert.equal(rl.consumeLive("1.1.1.1", baseNow + 1000).allowed, true);
  const minBlocked = rl.consumeLive("1.1.1.1", baseNow + 2000);
  assert.equal(minBlocked.allowed, false);
  assert.equal(minBlocked.reason, "ip_minute_limit_exceeded");

  // After 61s, IP 1.1.1.1 can make 3rd call today, then hits daily IP cap
  assert.equal(rl.consumeLive("1.1.1.1", baseNow + 61_000).allowed, true);
  const dayBlocked = rl.consumeLive("1.1.1.1", baseNow + 122_000);
  assert.equal(dayBlocked.allowed, false);
  assert.equal(dayBlocked.reason, "ip_daily_limit_exceeded");

  // Second IP consumes the 4th (last) global live call, then hits global cap
  assert.equal(rl.consumeLive("2.2.2.2", baseNow + 123_000).allowed, true);
  const globalBlocked = rl.consumeLive("3.3.3.3", baseNow + 124_000);
  assert.equal(globalBlocked.allowed, false);
  assert.equal(globalBlocked.reason, "global_daily_budget_exhausted");
});

test("proxy-core YouComProxyClient: NVDA QoQ-as-YoY trap, MSFT/TSLA Verified, User-Agent header & zero key leakage", async () => {
  const tmpCache = path.join(os.tmpdir(), `ledgerpeer-client-l2-${Date.now()}.json`);
  const store = new CacheStore({ cacheFile: tmpCache });

  let capturedHeaders = null;
  const fakeFetch = async (_url, opts) => {
    capturedHeaders = opts.headers;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        output: {
          content: "Apple FY2026 revenue was $410.0bn per Form 10-K filed 2026-11-01.",
          sources: [{ url: "https://www.sec.gov/Archives/edgar/data/320193/aapl-20260926.htm", title: "aapl-20260926" }],
        },
        warnings: [],
      }),
    };
  };

  const client = new YouComProxyClient({ cacheStore: store, fetchImpl: fakeFetch });

  // NVDA QoQ vs YoY trap -> Contradicted
  const nvdaTrap = await client.verifyClaim({
    ticker: "NVDA",
    claim: "NVIDIA Q3 FY2027 total revenue grew +20% YoY and Data Center revenue grew +21% YoY.",
  });
  assert.equal(nvdaTrap.ok, true);
  assert.equal(nvdaTrap.receipt.verdict, "Contradicted");
  assert.equal(nvdaTrap.receipt.source_mode, "snapshot");
  assert.match(nvdaTrap.receipt.warnings.join(" "), /sequential \(QoQ\)/i);

  // MSFT & TSLA -> Verified
  const msftOk = await client.verifyClaim({
    ticker: "MSFT",
    claim: "Microsoft filed its FY2026 Form 10-K and FY2027 Q1 Form 10-Q on SEC EDGAR.",
  });
  assert.equal(msftOk.receipt.verdict, "Verified");

  const tslaOk = await client.verifyClaim({
    ticker: "TSLA",
    claim: "Tesla FY2025 automotive revenue was $69.526 billion and energy generation and storage revenue was $12.771 billion.",
  });
  assert.equal(tslaOk.receipt.verdict, "Verified");

  // Mocked L3 call -> User-Agent: LedgerPeer/1.0 and zero secret leakage
  const prevKey = process.env.YOUCOM_API_KEY;
  process.env.YOUCOM_API_KEY = "super-secret-unit-test-key-999";
  try {
    const liveRes = await client.verifyClaim({
      ticker: "AAPL",
      claim: "Apple FY2026 revenue was $410.0bn.",
      forceLive: true,
    });
    assert.equal(liveRes.ok, true);
    assert.equal(liveRes.receipt.source_mode, "live");
    assert.equal(capturedHeaders["User-Agent"], "LedgerPeer/1.0");
    assert.doesNotMatch(JSON.stringify(liveRes), /super-secret-unit-test-key-999/);
  } finally {
    if (prevKey === undefined) delete process.env.YOUCOM_API_KEY;
    else process.env.YOUCOM_API_KEY = prevKey;
    if (fs.existsSync(tmpCache)) fs.unlinkSync(tmpCache);
  }
});

test("Edge Privacy Gate: regex redaction, no top-level static WASM import, opt-in WASM NER & graceful fallback", async () => {
  // 1. Static source verification: NO top-level static import of @huggingface/transformers
  const gateSrc = fs.readFileSync(
    path.resolve("sites/diligence-desk/privacy-gate.js"),
    "utf8",
  );
  assert.doesNotMatch(gateSrc, /^\s*import\s+.*@huggingface\/transformers/m);
  assert.match(gateSrc, /@huggingface\/transformers@3/);

  // 2. Regex mode (default OFF)
  const sample = "CONFIDENTIAL Project Titan (NDA-8841): Contact jane.doe@hedgefund.io or 415-555-0199 regarding NVIDIA FY2026 $215.938bn revenue.";
  const regexRes = await runPrivacyGate(sample, { useWasm: false });
  assert.equal(regexRes.wasmUsed, false);
  assert.equal(regexRes.mode, "regex");
  assert.ok(regexRes.count >= 5);
  assert.doesNotMatch(regexRes.redactedText, /jane\.doe@hedgefund\.io/);
  assert.doesNotMatch(regexRes.redactedText, /415-555-0199/);
  assert.doesNotMatch(regexRes.redactedText, /Project Titan/);
  assert.doesNotMatch(regexRes.redactedText, /NDA-8841/);
  assert.match(regexRes.redactedText, /NVIDIA FY2026 \$215\.938bn/);
  assert.match(regexRes.badgeText, /Redacted locally in browser \(Regex\): \d+ entities stripped/);

  // 3. Opt-in WASM mode with mocked dynamic importer
  resetWasmPipelineCache();
  const wasmRes = await runPrivacyGate("Alice Vance at Apex Capital asked about NVIDIA revenue.", {
    useWasm: true,
    importer: async () => ({
      env: {},
      pipeline: async () => async () => [
        { entity_group: "PER", word: "Alice Vance" },
        { entity_group: "ORG", word: "Apex Capital" },
        { entity_group: "ORG", word: "NVIDIA" }, // protected public company
      ],
    }),
  });
  assert.equal(wasmRes.wasmUsed, true);
  assert.equal(wasmRes.mode, "wasm");
  assert.doesNotMatch(wasmRes.redactedText, /Alice Vance/);
  assert.doesNotMatch(wasmRes.redactedText, /Apex Capital/);
  assert.match(wasmRes.redactedText, /NVIDIA/);
  assert.match(wasmRes.badgeText, /Redacted locally in browser \(WASM\): 2 entities stripped · 0 bytes leaked to Site B/);

  // 4. Graceful fallback when WASM CDN fails
  resetWasmPipelineCache();
  const fbRes = await runPrivacyGate("Contact Mr. John Smith at john@fund.com about NVDA.", {
    useWasm: true,
    importer: async () => { throw new Error("Simulated offline CDN"); },
  });
  assert.equal(fbRes.wasmUsed, false);
  assert.equal(fbRes.mode, "regex-fallback");
  assert.doesNotMatch(fbRes.redactedText, /john@fund\.com/);
  assert.doesNotMatch(fbRes.redactedText, /John Smith/);
  assert.match(fbRes.badgeText, /Regex fallback/);

  // Verify pure regex helper directly
  const direct = redactWithRegex("Email a@b.co");
  assert.equal(direct.count, 1);
});
