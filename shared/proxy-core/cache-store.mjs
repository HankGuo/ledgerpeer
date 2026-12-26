import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BUNDLED_SNAPSHOTS_DIR = path.join(REPO_ROOT, "snapshots");
const LEGACY_SNAPSHOTS_DIR = "/workspace/agentic-web-hackathon/snapshots";

/**
 * Resolve the L1 snapshot directory:
 * 1. SNAPSHOTS_DIR env override (if set)
 * 2. <repo>/snapshots/ (bundled, self-contained)
 * 3. legacy workspace path /workspace/agentic-web-hackathon/snapshots/
 */
export function resolveSnapshotsDir() {
  if (process.env.SNAPSHOTS_DIR) return process.env.SNAPSHOTS_DIR;
  if (fs.existsSync(path.join(BUNDLED_SNAPSHOTS_DIR, "nvda.json"))) return BUNDLED_SNAPSHOTS_DIR;
  return LEGACY_SNAPSHOTS_DIR;
}

const DEFAULT_SNAPSHOTS_DIR = resolveSnapshotsDir();
const DEFAULT_CACHE_FILE = process.env.L2_CACHE_FILE || path.join(REPO_ROOT, ".cache-l2.json");
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export const SNAPSHOT_CATALOG = [
  {
    id: "nvda",
    ticker: "NVDA",
    company: "NVIDIA Corporation",
    fiscal_period: "FY2026 10-K & Q3 FY2027 10-Q",
    sample_claim: "NVIDIA FY2026 total revenue reached $215.938bn (+65% YoY) with Data Center revenue of $193.737bn and Q3 FY2027 revenue of $115.844bn (74.8% gross margin).",
    contradicted_claim: "NVIDIA Q3 FY2027 total revenue grew +20% YoY and Data Center revenue grew +21% YoY.",
    contradiction_reason: "SEC Q3 FY2027 Form 10-Q (nvda-20261025.htm) shows +20% total revenue and +21% Data Center are sequential (QoQ) changes, not YoY — true YoY growth was +103% total revenue and +110% Data Center.",
    source_url: "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000101/nvda-20261025.htm",
    keywords: ["nvda", "nvidia", "blackwell", "h20", "215.938", "193.737", "115.844", "1045810"],
  },
  {
    id: "msft",
    ticker: "MSFT",
    company: "Microsoft Corporation",
    fiscal_period: "FY2026 10-K & FY2027 Q1 10-Q",
    sample_claim: "Microsoft filed its FY2026 Form 10-K (period ended June 30, 2026) and FY2027 Q1 Form 10-Q (period ended September 30, 2026) on SEC EDGAR.",
    contradicted_claim: "Microsoft FY2026 total revenue was $195.0bn with operating margin of 28%.",
    contradiction_reason: "Claimed figures ($195.0bn revenue / 28% margin) diverge >8% from Microsoft SEC EDGAR FY2026 Form 10-K filings.",
    source_url: "https://www.sec.gov/Archives/edgar/data/789019/000119312526436133/msft-20260930.htm",
    keywords: ["msft", "microsoft", "azure", "intelligent cloud", "281.724", "789019"],
  },
  {
    id: "tsla",
    ticker: "TSLA",
    company: "Tesla, Inc.",
    fiscal_period: "FY2025 10-K & Q3 2026 10-Q",
    sample_claim: "Tesla FY2025 automotive revenue was $69.526 billion and energy generation and storage revenue was $12.771 billion; Q3 2026 automotive revenue was $20.560 billion.",
    contradicted_claim: "Tesla FY2025 energy generation and storage revenue surpassed automotive revenue at $75 billion.",
    contradiction_reason: "SEC FY2025 Form 10-K (tsla-20251231.htm) reports energy generation and storage revenue of $12.771B vs automotive revenue of $69.526B.",
    source_url: "https://www.sec.gov/Archives/edgar/data/1318605/000162828026066775/tsla-20260930.htm",
    keywords: ["tsla", "tesla", "69.526", "12.771", "20.560", "1318605"],
  },
];

/**
 * Normalize FRED 10Y Treasury (DGS10) display in L1 snapshots to official FRED 5.02% (2026-12-22)
 * instead of mirror-reported 5.04% (2026-12-24).
 */
export function normalizeFredDgs10(raw) {
  if (!raw || typeof raw !== "object") return raw;
  const cloned = structuredClone(raw);
  if (typeof cloned?.output?.content === "string") {
    cloned.output.content = cloned.output.content
      .replace(/5\.04%(\s*(?:on|as of)?\s*(?:Dec(?:ember)?\.?\s*24,?\s*2026|2026-12-24))/gi, "5.02% (official FRED DGS10 observation on 2026-12-22)")
      .replace(/\b5\.04%\b/g, "5.02% (FRED DGS10, 2026-12-22)");
  }
  return cloned;
}

export class CacheStore {
  constructor({ snapshotsDir = DEFAULT_SNAPSHOTS_DIR, cacheFile = DEFAULT_CACHE_FILE, ttlMs = DEFAULT_TTL_MS } = {}) {
    this.snapshotsDir = snapshotsDir;
    this.cacheFile = cacheFile;
    this.ttlMs = ttlMs;
    this.memory = new Map();
    this._loadL2FromDisk();
  }

  _loadL2FromDisk() {
    try {
      if (!fs.existsSync(this.cacheFile)) return;
      const raw = JSON.parse(fs.readFileSync(this.cacheFile, "utf8"));
      const now = Date.now();
      for (const [k, entry] of Object.entries(raw || {})) {
        if (entry && typeof entry.expiresAt === "number" && entry.expiresAt > now) {
          this.memory.set(k, entry);
        }
      }
    } catch {
      // Start clean on missing/corrupt L2 cache
    }
  }

  _persistL2ToDisk() {
    try {
      const obj = {};
      const now = Date.now();
      for (const [k, v] of this.memory.entries()) {
        if (v.expiresAt > now) obj[k] = v;
      }
      fs.writeFileSync(this.cacheFile, JSON.stringify(obj, null, 2), "utf8");
    } catch {
      // Best-effort persistence
    }
  }

  _readIndexMetadata() {
    try {
      const idxPath = path.join(this.snapshotsDir, "index.json");
      if (!fs.existsSync(idxPath)) return null;
      return JSON.parse(fs.readFileSync(idxPath, "utf8"));
    } catch {
      return null;
    }
  }

  static makeKey(namespace, payload) {
    return crypto
      .createHash("sha256")
      .update(`${namespace}:${JSON.stringify(payload)}`)
      .digest("hex");
  }

  listSnapshots() {
    const idx = this._readIndexMetadata();
    const byTicker = new Map((idx?.snapshots || []).map((s) => [String(s.ticker || "").toUpperCase(), s]));

    return SNAPSHOT_CATALOG.map((meta) => {
      const filePath = path.join(this.snapshotsDir, `${meta.id}.json`);
      const idxEntry = byTicker.get(meta.ticker);
      let available = false;
      let citationsCount = idxEntry?.source_count || 0;
      let excerpt = "";
      try {
        if (fs.existsSync(filePath)) {
          const parsed = normalizeFredDgs10(JSON.parse(fs.readFileSync(filePath, "utf8")));
          const content = parsed?.output?.content || parsed?.content || "";
          const sources = parsed?.output?.sources || parsed?.citations || parsed?.sources || [];
          available = Boolean(content);
          citationsCount = Array.isArray(sources) ? sources.length : citationsCount;
          excerpt = String(content).replace(/\s+/g, " ").trim().slice(0, 240);
        }
      } catch {
        available = false;
      }
      return {
        ...meta,
        available,
        citations_count: citationsCount,
        sec_gov_source_count: idxEntry?.sec_gov_source_count ?? null,
        fred_source_count: idxEntry?.fred_source_count ?? null,
        fetched_at: idxEntry?.fetched_at ?? null,
        fred_dgs10_benchmark: "5.02% (2026-12-22, official FRED DGS10)",
        excerpt,
      };
    });
  }

  getSnapshotById(id) {
    const clean = String(id || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const meta = SNAPSHOT_CATALOG.find((s) => s.id === clean || s.ticker.toLowerCase() === clean);
    if (!meta) return null;
    const filePath = path.join(this.snapshotsDir, `${meta.id}.json`);
    if (!fs.existsSync(filePath)) return null;
    try {
      const raw = normalizeFredDgs10(JSON.parse(fs.readFileSync(filePath, "utf8")));
      return { meta, raw };
    } catch {
      return null;
    }
  }

  matchSnapshot({ ticker = "", company = "", query = "", url = "" } = {}) {
    const haystack = `${ticker} ${company} ${query} ${url}`.toLowerCase();
    if (!haystack.trim()) return null;
    for (const meta of SNAPSHOT_CATALOG) {
      if (meta.keywords.some((kw) => haystack.includes(kw))) {
        const hit = this.getSnapshotById(meta.id);
        if (hit) return hit;
      }
    }
    return null;
  }

  getL2(key) {
    const entry = this.memory.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.memory.delete(key);
      return null;
    }
    return entry.value;
  }

  setL2(key, value, ttlMs = this.ttlMs) {
    this.memory.set(key, {
      value,
      storedAt: Date.now(),
      expiresAt: Date.now() + ttlMs,
    });
    this._persistL2ToDisk();
  }
}
