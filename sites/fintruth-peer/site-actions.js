// FinTruth Peer site actions (loaded on the Site B origin via agent-manifest.json).
function classifyUrlLocal(url = "") {
  const u = String(url || "").toLowerCase();
  if (u.includes("sec.gov/") || u.includes("edgar")) return { authority: "SEC_EDGAR", is_primary: true };
  if (u.includes("fred.stlouisfed.org") || u.includes("federalreserve.gov")) return { authority: "FRED", is_primary: true };
  if (u.includes("spglobal.com") || u.includes("capitaliq")) return { authority: "SP_GLOBAL", is_primary: true };
  if (/q4cdn\.com|investor\.|ir\.|nvidia\.com|microsoft\.com|tesla\.com/i.test(u)) return { authority: "OFFICIAL_IR", is_primary: true };
  return { authority: "SECONDARY", is_primary: false };
}

class FinTruthSiteActions {
  static registerActions(actions) {
    actions.register({
      name: "verify_claim",
      description: "Verify a financial or macroeconomic claim against SEC EDGAR, S&P Global, and FRED via FinTruth Peer's backend proxy. Returns a standardized VerificationReceipt (verdict: Verified | Contradicted | Stale, confidence, citations, staleness, source_mode).",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["claim"],
        properties: {
          claim: { type: "string", minLength: 3, maxLength: 600, description: "The specific financial or macroeconomic claim to verify." },
          ticker: { type: "string", maxLength: 16, description: "Optional stock ticker symbol, e.g. NVDA, MSFT, TSLA." },
          company: { type: "string", maxLength: 120, description: "Optional company name." },
          fiscal_period: { type: "string", maxLength: 64, description: "Optional fiscal period, e.g. FY2026 10-K or Q3 FY2027." }
        }
      },
      execute: async (args = {}) => {
        const qs = new URLSearchParams();
        if (args.claim) qs.set("claim", args.claim);
        if (args.ticker) qs.set("ticker", args.ticker);
        if (args.company) qs.set("company", args.company);
        if (args.fiscal_period) qs.set("fiscal_period", args.fiscal_period);
        const res = await fetch("/api/finance-verify?" + qs.toString());
        const data = await res.json();
        if (window.__FINTRUTH_APP__?.onReceipt && data?.receipt) {
          window.__FINTRUTH_APP__.onReceipt(data.receipt);
        }
        return data;
      }
    });

    actions.register({
      name: "check_source_authority",
      description: "Classify a citation URL's authority tier (SEC_EDGAR, FRED, SP_GLOBAL, OFFICIAL_IR, SECONDARY) and list available zero-key benchmark snapshots (NVDA, MSFT, TSLA).",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          url: { type: "string", maxLength: 500, description: "Optional citation URL to classify." }
        }
      },
      execute: async (args = {}) => {
        const snapRes = await fetch("/api/snapshots");
        const snapData = await snapRes.json();
        const urlCheck = args.url ? { url: args.url, ...classifyUrlLocal(args.url) } : null;
        return {
          ok: true,
          peer_origin: window.location.origin,
          node_role: "read-only-financial-verification-peer",
          url_authority: urlCheck,
          available_snapshots: snapData.snapshots || []
        };
      }
    });
  }
}

export const registerActions = FinTruthSiteActions.registerActions;
