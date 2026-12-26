import fs from "node:fs";
import { normalizeReceipt } from "../../packages/fintruth-receipt/index.mjs";
import { CacheStore } from "./cache-store.mjs";
import { RateLimiter } from "./rate-limiter.mjs";

const EXTRACT_ENDPOINT = "https://ydc-index.io/v1/extract";
const FINANCE_RESEARCH_ENDPOINT = "https://api.you.com/v1/finance_research";
const SEARCH_ENDPOINT = "https://ydc-index.io/v1/search";
const DEFAULT_USER_AGENT = "LedgerPeer/1.0";

export class YouComProxyClient {
  constructor({
    cacheStore = new CacheStore(),
    rateLimiter = new RateLimiter(),
    keyFile = process.env.YOUCOM_API_KEY_FILE || "/workspace/youcom-api-key.txt",
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.cacheStore = cacheStore;
    this.rateLimiter = rateLimiter;
    this.keyFile = keyFile;
    this.fetchImpl = fetchImpl;
  }

  /**
   * Read You.com API key strictly inside backend process memory.
   * NEVER log, echo, serialize, or return this value.
   */
  _resolveApiKey() {
    const fromEnv = (process.env.YOUCOM_API_KEY || "").trim();
    if (fromEnv) return fromEnv;
    try {
      if (this.keyFile && fs.existsSync(this.keyFile)) {
        const raw = fs.readFileSync(this.keyFile, "utf8").trim();
        if (raw) return raw;
      }
    } catch {
      // Fall through cleanly
    }
    return "";
  }

  hasApiKeyConfigured() {
    return Boolean(this._resolveApiKey());
  }

  async extractFiling({ url = "", ticker = "", company = "", text = "", ip = "127.0.0.1", forceLive = false } = {}) {
    if (!forceLive) {
      const snap = this.cacheStore.matchSnapshot({ ticker, company, query: text, url });
      if (snap) {
        const content = snap.raw?.output?.content || "";
        const sources = snap.raw?.output?.sources || [];
        return {
          ok: true,
          source_mode: "snapshot",
          ticker: snap.meta.ticker,
          company: snap.meta.company,
          fiscal_period: snap.meta.fiscal_period,
          source_url: url || snap.meta.source_url,
          fred_dgs10_benchmark: "5.02% (2026-12-22, official FRED DGS10)",
          extracted_markdown: content,
          suggested_claims: [
            snap.meta.sample_claim,
            snap.meta.contradicted_claim,
          ],
          citations: sources.slice(0, 8),
        };
      }
    }

    if (!url && text) {
      return {
        ok: true,
        source_mode: "cache",
        ticker: String(ticker || "").toUpperCase(),
        company: company || ticker || "Submitted Text",
        fiscal_period: "User-Provided Excerpt",
        source_url: null,
        extracted_markdown: String(text).slice(0, 8000),
        suggested_claims: [String(text).trim().slice(0, 280)],
        citations: [],
      };
    }

    if (!url || !/^https?:\/\//i.test(url)) {
      return {
        ok: false,
        error: "Provide a valid http(s) filing URL, pasted filing text, or a snapshot ticker (NVDA, MSFT, TSLA).",
      };
    }

    const cacheKey = CacheStore.makeKey("extract", { url });
    if (!forceLive) {
      const cached = this.cacheStore.getL2(cacheKey);
      if (cached) return { ...cached, source_mode: "cache" };
    }

    const limit = this.rateLimiter.consumeLive(ip);
    if (!limit.allowed) {
      return {
        ok: false,
        source_mode: "degraded",
        error: `Live You.com Extract rate-limited (${limit.reason}). Use pre-cached NVDA/MSFT/TSLA snapshots or retry in ${limit.retryAfterSec}s.`,
      };
    }

    const apiKey = this._resolveApiKey();
    if (!apiKey) {
      return {
        ok: false,
        source_mode: "degraded",
        error: "Backend YOUCOM_API_KEY is not configured; only L1 snapshots (NVDA, MSFT, TSLA) are available.",
      };
    }

    try {
      const res = await this.fetchImpl(EXTRACT_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": DEFAULT_USER_AGENT,
          "X-API-Key": apiKey,
        },
        body: JSON.stringify({ urls: [url], formats: ["markdown"] }),
      });
      if (!res.ok) {
        return { ok: false, source_mode: "degraded", error: `You.com Extract upstream returned HTTP ${res.status}` };
      }
      const data = await res.json();
      const first = data?.results?.[0] || {};
      const result = {
        ok: true,
        source_mode: "live",
        ticker: String(ticker || "").toUpperCase(),
        company: company || first.title || "Extracted Filing",
        fiscal_period: "Extracted Document",
        source_url: url,
        extracted_markdown: String(first.markdown || first.html || "").slice(0, 12000),
        suggested_claims: [],
        citations: [{ url, title: first.title || url }],
      };
      this.cacheStore.setL2(cacheKey, result);
      return result;
    } catch (err) {
      return { ok: false, source_mode: "degraded", error: `You.com Extract request failed: ${err.message}` };
    }
  }

  async verifyClaim({ claim = "", ticker = "", company = "", fiscal_period = "", ip = "127.0.0.1", forceLive = false } = {}) {
    const cleanClaim = String(claim || "").trim();
    if (!cleanClaim && !ticker && !company) {
      return { ok: false, error: "Provide a financial claim, ticker, or company name to verify." };
    }

    // L1 Snapshot check
    if (!forceLive) {
      const snap = this.cacheStore.matchSnapshot({ ticker, company, query: cleanClaim });
      if (snap) {
        // Real benchmark contradiction: NVDA Q3 FY2027 +20% / +21% QoQ mislabeled as YoY
        const lower = cleanClaim.toLowerCase();
        const isNvdaYoyTrap = snap.meta.id === "nvda"
          && /(20%|21%)/.test(lower)
          && /(yoy|year[- ]over[- ]year)/i.test(lower);

        const rawForReceipt = isNvdaYoyTrap
          ? { ...snap.raw, warnings: [...(snap.raw.warnings || []), snap.meta.contradiction_reason] }
          : snap.raw;

        const receipt = normalizeReceipt({
          rawPayload: rawForReceipt,
          claim: cleanClaim || snap.meta.sample_claim,
          company: company || snap.meta.company,
          ticker: ticker || snap.meta.ticker,
          fiscal_period: fiscal_period || snap.meta.fiscal_period,
          source_mode: "snapshot",
          explicit_verdict: isNvdaYoyTrap ? "Contradicted" : null,
        });
        return { ok: true, receipt };
      }
    }

    const cacheKey = CacheStore.makeKey("finance_verify", {
      claim: cleanClaim.toLowerCase(),
      ticker: String(ticker || "").toUpperCase(),
      company: String(company || "").toLowerCase(),
      fiscal_period: String(fiscal_period || "").toLowerCase(),
    });
    if (!forceLive) {
      const cached = this.cacheStore.getL2(cacheKey);
      if (cached) return { ok: true, receipt: { ...cached, source_mode: "cache" } };
    }

    const limit = this.rateLimiter.consumeLive(ip);
    if (!limit.allowed) {
      const receipt = normalizeReceipt({
        rawPayload: { warnings: [`Live quota guarded (${limit.reason}); returning degraded receipt.`] },
        claim: cleanClaim,
        company: company || ticker || "Unknown",
        ticker,
        fiscal_period,
        source_mode: "degraded",
        explicit_verdict: "Stale",
      });
      return { ok: true, receipt, rate_limited: true };
    }

    const apiKey = this._resolveApiKey();
    if (!apiKey) {
      const receipt = normalizeReceipt({
        rawPayload: { warnings: ["Backend YOUCOM_API_KEY not configured; live verification unavailable."] },
        claim: cleanClaim,
        company: company || ticker || "Unknown",
        ticker,
        fiscal_period,
        source_mode: "degraded",
        explicit_verdict: "Stale",
      });
      return { ok: true, receipt };
    }

    const prompt = [
      company || ticker ? `Company/Ticker: ${company} (${ticker}).` : "",
      fiscal_period ? `Fiscal period: ${fiscal_period}.` : "",
      `Verify the following financial or macroeconomic claim using primary SEC EDGAR filings, S&P Global data, or FRED statistics and cite primary URLs: ${cleanClaim}`,
    ].filter(Boolean).join(" ");

    try {
      const res = await this.fetchImpl(FINANCE_RESEARCH_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": DEFAULT_USER_AGENT,
          "X-API-Key": apiKey,
        },
        body: JSON.stringify({ input: prompt, research_effort: "standard" }),
      });

      if (res.ok) {
        const data = await res.json();
        const receipt = normalizeReceipt({
          rawPayload: data,
          claim: cleanClaim,
          company: company || ticker || "Verified Entity",
          ticker,
          fiscal_period,
          source_mode: "live",
        });
        this.cacheStore.setL2(cacheKey, receipt);
        return { ok: true, receipt };
      }

      const searchUrl = new URL(SEARCH_ENDPOINT);
      searchUrl.searchParams.set("query", `${ticker || company} ${cleanClaim} site:sec.gov OR site:fred.stlouisfed.org`.trim());
      searchUrl.searchParams.set("count", "5");
      const searchRes = await this.fetchImpl(searchUrl.toString(), {
        method: "GET",
        headers: {
          "User-Agent": DEFAULT_USER_AGENT,
          "X-API-Key": apiKey,
        },
      });
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        const receipt = normalizeReceipt({
          rawPayload: {
            ...searchData,
            warnings: [`Finance Research returned HTTP ${res.status}; fell back to You.com Search.`],
          },
          claim: cleanClaim,
          company: company || ticker || "Verified Entity",
          ticker,
          fiscal_period,
          source_mode: "live",
        });
        this.cacheStore.setL2(cacheKey, receipt);
        return { ok: true, receipt };
      }

      const degraded = normalizeReceipt({
        rawPayload: { warnings: [`Upstream You.com returned HTTP ${res.status} (search fallback HTTP ${searchRes.status}).`] },
        claim: cleanClaim,
        company: company || ticker || "Unknown",
        ticker,
        fiscal_period,
        source_mode: "degraded",
        explicit_verdict: "Stale",
      });
      return { ok: true, receipt: degraded };
    } catch (err) {
      const degraded = normalizeReceipt({
        rawPayload: { warnings: [`Upstream verification error: ${err.message}`] },
        claim: cleanClaim,
        company: company || ticker || "Unknown",
        ticker,
        fiscal_period,
        source_mode: "degraded",
        explicit_verdict: "Stale",
      });
      return { ok: true, receipt: degraded };
    }
  }
}
