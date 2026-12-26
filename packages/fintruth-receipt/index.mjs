import crypto from "node:crypto";

export const RECEIPT_VERSION = "fintruth-receipt/v1";
export const DEFAULT_MAX_AGE_DAYS = 180;

export const AUTHORITY_TIERS = Object.freeze({
  SEC_EDGAR: { rank: 1, primary: true, label: "SEC EDGAR Filing" },
  FRED: { rank: 1, primary: true, label: "Federal Reserve Economic Data (FRED)" },
  SP_GLOBAL: { rank: 1, primary: true, label: "S&P Global / Capital IQ" },
  OFFICIAL_IR: { rank: 2, primary: true, label: "Official Investor Relations" },
  SECONDARY: { rank: 3, primary: false, label: "Secondary / News Source" },
});

const OFFICIAL_IR_PATTERNS = [
  /q4cdn\.com/i,
  /investor\./i,
  /ir\./i,
  /secfilings\./i,
  /nvidia\.com/i,
  /microsoft\.com/i,
  /tesla\.com/i,
  /apple\.com/i,
  /alphabet\.com|abc\.xyz/i,
  /amazon\.com/i,
  /meta\.com/i,
];

/**
 * Classify a citation URL into a standardized financial authority tier.
 */
export function classifyAuthority(url = "", title = "") {
  const lowerUrl = String(url || "").toLowerCase();
  const lowerTitle = String(title || "").toLowerCase();

  if (lowerUrl.includes("sec.gov/") || lowerUrl.includes("edgar")) {
    return { authority: "SEC_EDGAR", is_primary: true };
  }
  if (lowerUrl.includes("fred.stlouisfed.org") || lowerUrl.includes("federalreserve.gov")) {
    return { authority: "FRED", is_primary: true };
  }
  if (lowerUrl.includes("spglobal.com") || lowerUrl.includes("capitaliq") || lowerTitle.includes("s&p global")) {
    return { authority: "SP_GLOBAL", is_primary: true };
  }
  if (OFFICIAL_IR_PATTERNS.some((re) => re.test(lowerUrl))) {
    return { authority: "OFFICIAL_IR", is_primary: true };
  }
  return { authority: "SECONDARY", is_primary: false };
}

/**
 * Extract an ISO date (YYYY-MM-DD) from SEC filing URLs, titles, or text snippets.
 */
export function extractFilingDate(text = "") {
  const s = String(text || "");
  // Match SEC filename pattern like nvda-20261025.htm or msft-20260331.htm
  const secMatch = s.match(/[-_/](20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/);
  if (secMatch) {
    return `${secMatch[1]}-${secMatch[2]}-${secMatch[3]}`;
  }
  // Match ISO date YYYY-MM-DD
  const isoMatch = s.match(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }
  // Match "Month DD, YYYY" (e.g. October 25, 2026 / June 30, 2025)
  const months = {
    january: "01", jan: "01", february: "02", feb: "02", march: "03", mar: "03",
    april: "04", apr: "04", may: "05", june: "06", jun: "06", july: "07", jul: "07",
    august: "08", aug: "08", september: "09", sep: "09", sept: "09",
    october: "10", oct: "10", november: "11", nov: "11", december: "12", dec: "12",
  };
  const named = s.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),\s+(20\d{2})\b/gi);
  if (named && named.length > 0) {
    const parsed = [];
    for (const token of named) {
      const m = token.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),\s+(20\d{2})$/);
      if (!m) continue;
      const mm = months[m[1].toLowerCase()];
      if (!mm) continue;
      const dd = m[2].padStart(2, "0");
      parsed.push(`${m[3]}-${mm}-${dd}`);
    }
    if (parsed.length > 0) {
      parsed.sort();
      return parsed[parsed.length - 1];
    }
  }
  return null;
}

/**
 * Compute staleness from citations and content relative to referenceDate (default: now).
 * Any filing older than maxAgeDays (default 180) triggers Stale.
 */
export function computeStaleness({ citations = [], content = "", referenceDate = new Date(), maxAgeDays = DEFAULT_MAX_AGE_DAYS } = {}) {
  const refMs = referenceDate instanceof Date ? referenceDate.getTime() : Date.parse(referenceDate);
  const dates = [];
  for (const c of citations) {
    const d = c.filed_date || extractFilingDate(c.url) || extractFilingDate(c.title);
    if (d) dates.push(d);
  }
  const contentDate = extractFilingDate(content);
  if (contentDate) dates.push(contentDate);

  if (dates.length === 0) {
    return {
      is_stale: false,
      max_age_days: maxAgeDays,
      latest_filing_date: null,
      age_days: null,
      reason: null,
    };
  }

  dates.sort();
  const latest = dates[dates.length - 1];
  const latestMs = Date.parse(`${latest}T00:00:00Z`);
  const ageDays = Number.isFinite(latestMs) && Number.isFinite(refMs)
    ? Math.max(0, Math.floor((refMs - latestMs) / 86400000))
    : null;
  const isStale = ageDays !== null && ageDays > maxAgeDays;

  return {
    is_stale: isStale,
    max_age_days: maxAgeDays,
    latest_filing_date: latest,
    age_days: ageDays,
    reason: isStale ? `Latest primary filing (${latest}) is ${ageDays} days old (> ${maxAgeDays}-day threshold).` : null,
  };
}

/**
 * Validate and normalize citations from You.com Finance Research, Extract, or Search payloads.
 */
export function normalizeCitations(rawSources = [], referenceDate = new Date()) {
  const refMs = referenceDate instanceof Date ? referenceDate.getTime() : Date.parse(referenceDate);
  const seen = new Set();
  const out = [];

  for (const src of Array.isArray(rawSources) ? rawSources : []) {
    const url = typeof src === "string" ? src : (src?.url || src?.link || src?.source_url || "");
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);

    const title = (typeof src === "object" && src?.title) ? String(src.title).trim() : url;
    const { authority, is_primary } = classifyAuthority(url, title);
    const filed_date = (typeof src === "object" && src?.filed_date) || extractFilingDate(url) || extractFilingDate(title);
    let age_days = null;
    if (filed_date && Number.isFinite(refMs)) {
      const ms = Date.parse(`${filed_date}T00:00:00Z`);
      if (Number.isFinite(ms)) age_days = Math.max(0, Math.floor((refMs - ms) / 86400000));
    }
    out.push({ url, title, authority, is_primary, filed_date, age_days });
  }

  out.sort((a, b) => (AUTHORITY_TIERS[a.authority]?.rank ?? 9) - (AUTHORITY_TIERS[b.authority]?.rank ?? 9));
  return out;
}

/**
 * Extract numeric figures (billions / millions / percentages) to detect obvious numerical contradictions.
 */
function extractKeyNumbers(text = "") {
  const nums = [];
  const s = String(text || "");
  const moneyRe = /\$\s*(\d+(?:\.\d+)?)\s*(bn|b|billion|m|million|t|trillion)?\b/gi;
  let m;
  while ((m = moneyRe.exec(s)) !== null) {
    let val = parseFloat(m[1]);
    const unit = (m[2] || "").toLowerCase();
    if (unit === "t" || unit === "trillion") val *= 1000;
    else if (unit === "m" || unit === "million") val /= 1000;
    nums.push({ kind: "usd_bn", raw: m[0], value: val });
  }
  const pctRe = /(\d+(?:\.\d+)?)\s*%/g;
  while ((m = pctRe.exec(s)) !== null) {
    nums.push({ kind: "pct", raw: m[0], value: parseFloat(m[1]) });
  }
  return nums;
}

/**
 * Compare a claim's figures against authoritative evidence text to detect contradictions.
 */
export function evaluateVerdict({ claim = "", evidence = "", citations = [], staleness = null, explicitVerdict = null } = {}) {
  const warnings = [];
  const primaryCount = citations.filter((c) => c.is_primary).length;

  if (explicitVerdict && ["Verified", "Contradicted", "Stale"].includes(explicitVerdict)) {
    return { verdict: explicitVerdict, confidence: primaryCount > 0 ? 0.92 : 0.72, warnings };
  }

  const claimNums = extractKeyNumbers(claim);
  const evidenceNums = extractKeyNumbers(evidence);

  let contradicted = false;
  if (claimNums.length > 0 && evidenceNums.length > 0) {
    // Check if every numeric claim figure is reasonably close to some figure of the same kind in evidence
    const unmatched = [];
    for (const cn of claimNums) {
      const sameKind = evidenceNums.filter((en) => en.kind === cn.kind);
      if (sameKind.length === 0) continue;
      const closest = sameKind.reduce((best, en) => {
        const rel = Math.abs(en.value - cn.value) / Math.max(Math.abs(en.value), 1e-6);
        return rel < best ? rel : best;
      }, Infinity);
      if (closest > 0.08) {
        unmatched.push(cn.raw);
      }
    }
    if (unmatched.length > 0) {
      contradicted = true;
      warnings.push(`Claim figure(s) [${unmatched.join(", ")}] diverge >8% from primary filing evidence.`);
    }
  }

  if (contradicted) {
    return { verdict: "Contradicted", confidence: primaryCount > 0 ? 0.91 : 0.75, warnings };
  }

  if (staleness?.is_stale) {
    warnings.push(staleness.reason);
    return { verdict: "Stale", confidence: primaryCount > 0 ? 0.85 : 0.65, warnings };
  }

  if (primaryCount === 0) {
    warnings.push("No primary SEC EDGAR / FRED / S&P Global / Official IR citation found; treat as low-confidence.");
    return { verdict: "Stale", confidence: 0.45, warnings };
  }

  return { verdict: "Verified", confidence: Math.min(0.97, 0.82 + Math.min(primaryCount, 5) * 0.03), warnings };
}

/**
 * Normalize a raw You.com Finance Research / Extract / Search payload into a VerificationReceipt.
 */
export function normalizeReceipt({
  rawPayload = {},
  claim = "",
  company = "",
  ticker = "",
  fiscal_period = "",
  source_mode = "live",
  explicit_verdict = null,
  referenceDate = new Date(),
  maxAgeDays = DEFAULT_MAX_AGE_DAYS,
} = {}) {
  const content =
    rawPayload?.output?.content ||
    rawPayload?.content ||
    rawPayload?.markdown ||
    rawPayload?.results?.[0]?.markdown ||
    rawPayload?.hits?.map((h) => h.snippets?.join(" ") || h.description || "").join("\n") ||
    "";

  const rawSources =
    rawPayload?.output?.sources ||
    rawPayload?.citations ||
    rawPayload?.sources ||
    rawPayload?.results?.map((r) => ({ url: r.url, title: r.title })) ||
    rawPayload?.hits?.map((h) => ({ url: h.url, title: h.title })) ||
    [];

  const citations = normalizeCitations(rawSources, referenceDate);
  const staleness = computeStaleness({ citations, content, referenceDate, maxAgeDays });
  const { verdict, confidence, warnings } = evaluateVerdict({
    claim,
    evidence: content,
    citations,
    staleness,
    explicitVerdict: explicit_verdict,
  });

  if (Array.isArray(rawPayload?.warnings)) {
    for (const w of rawPayload.warnings) {
      warnings.push(typeof w === "string" ? w : JSON.stringify(w));
    }
  }

  const normalizedSummary = content
    ? content.replace(/\s+/g, " ").trim().slice(0, 420)
    : "No authoritative filing text returned.";

  const hash = crypto
    .createHash("sha256")
    .update(`${ticker}|${company}|${fiscal_period}|${claim}|${verdict}`)
    .digest("hex")
    .slice(0, 12);

  return {
    receipt_version: RECEIPT_VERSION,
    receipt_id: `ftr_${hash}`,
    verdict,
    confidence: Number(confidence.toFixed(2)),
    claim: String(claim || `Verify primary filing metrics for ${company || ticker}`).trim(),
    company: String(company || ticker || "Unknown").trim(),
    ticker: String(ticker || "").toUpperCase(),
    fiscal_period: String(fiscal_period || "Latest Filing").trim(),
    summary: normalizedSummary,
    evidence_excerpt: content.slice(0, 2400),
    citations,
    staleness,
    verified_at: (referenceDate instanceof Date ? referenceDate : new Date(referenceDate)).toISOString(),
    source_mode,
    warnings,
  };
}

/**
 * Validate a VerificationReceipt object against required invariants.
 */
export function validateReceipt(receipt) {
  const errors = [];
  if (!receipt || typeof receipt !== "object") {
    return { valid: false, errors: ["Receipt must be an object"] };
  }
  if (receipt.receipt_version !== RECEIPT_VERSION) {
    errors.push(`Invalid receipt_version: ${receipt.receipt_version}`);
  }
  if (!["Verified", "Contradicted", "Stale"].includes(receipt.verdict)) {
    errors.push(`Invalid verdict: ${receipt.verdict}`);
  }
  if (typeof receipt.confidence !== "number" || receipt.confidence < 0 || receipt.confidence > 1) {
    errors.push("confidence must be a number in [0, 1]");
  }
  if (!Array.isArray(receipt.citations)) {
    errors.push("citations must be an array");
  }
  if (!["snapshot", "cache", "live", "degraded"].includes(receipt.source_mode)) {
    errors.push(`Invalid source_mode: ${receipt.source_mode}`);
  }
  return { valid: errors.length === 0, errors };
}
