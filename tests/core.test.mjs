import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyAuthority,
  computeStaleness,
  normalizeReceipt,
  validateReceipt,
} from "../packages/fintruth-receipt/index.mjs";
import { CacheStore, normalizeFredDgs10 } from "../shared/proxy-core/cache-store.mjs";
import { RateLimiter } from "../shared/proxy-core/rate-limiter.mjs";
import { YouComProxyClient } from "../shared/proxy-core/youcom-client.mjs";

test("fintruth-receipt: classifyAuthority maps primary & secondary domains", () => {
  assert.equal(classifyAuthority("https://www.sec.gov/Archives/edgar/data/1045810/nvda-20261025.htm").authority, "SEC_EDGAR");
  assert.equal(classifyAuthority("https://fred.stlouisfed.org/series/DGS10").authority, "FRED");
  assert.equal(classifyAuthority("https://www.spglobal.com/marketintelligence/en/").authority, "SP_GLOBAL");
  assert.equal(classifyAuthority("https://s201.q4cdn.com/141608511/files/10K-NVDA.pdf").authority, "OFFICIAL_IR");
  assert.equal(classifyAuthority("https://example.com/blog/nvda").authority, "SECONDARY");
});

test("fintruth-receipt: computeStaleness flags filings older than 180 days as Stale", () => {
  const ref = new Date("2026-12-27T00:00:00Z");
  const fresh = computeStaleness({
    citations: [{ url: "https://www.sec.gov/Archives/edgar/data/1045810/nvda-20261025.htm", title: "nvda-20261025" }],
    referenceDate: ref,
  });
  assert.equal(fresh.is_stale, false);
  assert.equal(fresh.latest_filing_date, "2026-10-25");

  const stale = computeStaleness({
    citations: [{ url: "https://www.sec.gov/Archives/edgar/data/789019/msft-20250630.htm", title: "msft-20250630" }],
    referenceDate: ref,
  });
  assert.equal(stale.is_stale, true);
  assert.ok(stale.age_days > 180);
});

test("cache-store: loads real L1 snapshots (NVDA, MSFT, TSLA) and normalizes FRED DGS10 5.04% -> 5.02%", () => {
  const store = new CacheStore({ cacheFile: "/tmp/ledgerpeer-test-l2.json" });
  const list = store.listSnapshots();
  assert.equal(list.length, 3);
  for (const s of list) {
    assert.equal(s.available, true, `Snapshot ${s.ticker} should be available`);
    assert.ok(s.citations_count >= 10, `Snapshot ${s.ticker} should have primary sources`);
  }
  const normalized = normalizeFredDgs10({ output: { content: "10Y Treasury stood at 5.04% on December 24, 2026." } });
  assert.match(normalized.output.content, /5\.02%/);
  assert.doesNotMatch(normalized.output.content, /5\.04%/);
});

test("rate-limiter: enforces per-IP minute cap and global daily circuit breaker", () => {
  const rl = new RateLimiter({ perIpPerMinute: 2, perIpPerDay: 5, globalDailyLiveCap: 3 });
  assert.equal(rl.consumeLive("1.1.1.1", 1000).allowed, true);
  assert.equal(rl.consumeLive("1.1.1.1", 2000).allowed, true);
  const thirdSameIp = rl.consumeLive("1.1.1.1", 3000);
  assert.equal(thirdSameIp.allowed, false);
  assert.equal(thirdSameIp.reason, "ip_minute_limit_exceeded");
  assert.equal(rl.consumeLive("2.2.2.2", 3000).allowed, true);
  const fourthGlobal = rl.consumeLive("3.3.3.3", 3000);
  assert.equal(fourthGlobal.allowed, false);
  assert.equal(fourthGlobal.reason, "global_daily_budget_exhausted");
});

test("youcom-client: L1 NVDA Verified & real QoQ-as-YoY Contradicted benchmark + User-Agent header on L3", async () => {
  const store = new CacheStore({ cacheFile: "/tmp/ledgerpeer-test-l2.json" });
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

  // 1. NVDA true claim -> Verified (snapshot)
  const okRes = await client.verifyClaim({
    ticker: "NVDA",
    claim: "NVIDIA FY2026 total revenue reached $215.938bn with Data Center revenue of $193.737bn.",
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.receipt.source_mode, "snapshot");
  assert.equal(okRes.receipt.verdict, "Verified");
  assert.equal(validateReceipt(okRes.receipt).valid, true);

  // 2. NVDA real QoQ-as-YoY trap -> Contradicted (snapshot)
  const trapRes = await client.verifyClaim({
    ticker: "NVDA",
    claim: "NVIDIA Q3 FY2027 total revenue grew +20% YoY and Data Center revenue grew +21% YoY.",
  });
  assert.equal(trapRes.ok, true);
  assert.equal(trapRes.receipt.source_mode, "snapshot");
  assert.equal(trapRes.receipt.verdict, "Contradicted");
  assert.match(trapRes.receipt.warnings.join(" "), /sequential \(QoQ\)/i);

  // 3. L3 mock call verifies User-Agent: LedgerPeer/1.0 and zero key leakage
  process.env.YOUCOM_API_KEY = "test-secret-do-not-leak";
  const liveRes = await client.verifyClaim({
    ticker: "AAPL",
    claim: "Apple FY2026 revenue was $410.0bn.",
    forceLive: true,
  });
  delete process.env.YOUCOM_API_KEY;
  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.receipt.source_mode, "live");
  assert.equal(capturedHeaders["User-Agent"], "LedgerPeer/1.0");
  assert.doesNotMatch(JSON.stringify(liveRes), /test-secret-do-not-leak/);
});
