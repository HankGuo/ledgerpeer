// Public read-only bridge actions shared by FinTruth Peer with cross-origin Open Agentic Web callers.
function classifyUrlLocal(url = "") {
  const u = String(url || "").toLowerCase();
  if (u.includes("sec.gov/") || u.includes("edgar")) return { authority: "SEC_EDGAR", is_primary: true };
  if (u.includes("fred.stlouisfed.org") || u.includes("federalreserve.gov")) return { authority: "FRED", is_primary: true };
  if (u.includes("spglobal.com") || u.includes("capitaliq")) return { authority: "SP_GLOBAL", is_primary: true };
  if (/q4cdn\.com|investor\.|ir\.|nvidia\.com|microsoft\.com|tesla\.com/i.test(u)) return { authority: "OFFICIAL_IR", is_primary: true };
  return { authority: "SECONDARY", is_primary: false };
}

class FinTruthBridgeActions {
  static CALLERS = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "verify_claim",
      description: "Verify a financial or macroeconomic claim against SEC EDGAR, S&P Global, and FRED and return a standardized VerificationReceipt.",
      effect: "read",
      availability: "bridge",
      callerOrigins: FinTruthBridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["claim"],
        properties: {
          claim: { type: "string", minLength: 3, maxLength: 600, description: "The specific financial or macroeconomic claim to verify." },
          ticker: { type: "string", maxLength: 16, description: "Optional stock ticker symbol, e.g. NVDA, MSFT, TSLA." },
          company: { type: "string", maxLength: 120, description: "Optional company name." },
          fiscal_period: { type: "string", maxLength: 64, description: "Optional fiscal period." }
        }
      },
      execute: async (args = {}) => {
        const url = new URL("../api/finance-verify", import.meta.url);
        if (args.claim) url.searchParams.set("claim", args.claim);
        if (args.ticker) url.searchParams.set("ticker", args.ticker);
        if (args.company) url.searchParams.set("company", args.company);
        if (args.fiscal_period) url.searchParams.set("fiscal_period", args.fiscal_period);
        const res = await fetch(url.href);
        return await res.json();
      }
    });

    actions.register({
      name: "check_source_authority",
      description: "Classify a citation URL's authority tier and list available benchmark snapshots on FinTruth Peer.",
      effect: "read",
      availability: "bridge",
      callerOrigins: FinTruthBridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          url: { type: "string", maxLength: 500, description: "Optional citation URL to classify." }
        }
      },
      execute: async (args = {}) => {
        const res = await fetch(new URL("../api/snapshots", import.meta.url).href);
        const snapData = await res.json();
        return {
          ok: true,
          peer_origin: window.location.origin,
          url_authority: args.url ? { url: args.url, ...classifyUrlLocal(args.url) } : null,
          available_snapshots: snapData.snapshots || []
        };
      }
    });
  }
}

export const registerActions = FinTruthBridgeActions.registerActions;
