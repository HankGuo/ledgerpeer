// LedgerPeer Diligence Desk site actions (loaded on Site A via agent-manifest.json).
class DiligenceSiteActions {
  static registerActions(actions) {
    actions.register({
      name: "list_snapshots",
      description: "List pre-cached zero-key benchmark snapshots (NVDA, MSFT, TSLA), current FRED DGS10 benchmark, and the configured FinTruth Peer link.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {}
      },
      execute: async () => {
        const res = await fetch("/api/snapshots");
        const data = await res.json();
        return {
          ok: true,
          desk_origin: window.location.origin,
          peer_origin: "https://fintruth-peer.vercel.app",
          peer_link: "https://fintruth-peer.vercel.app/",
          snapshots: data.snapshots || []
        };
      }
    });

    actions.register({
      name: "extract_filing",
      description: "Extract structured financial text and candidate claims from a filing URL, ticker snapshot (NVDA, MSFT, TSLA), or pasted excerpt via Site A's backend You.com Extract proxy.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          ticker: { type: "string", maxLength: 16, description: "Optional ticker symbol, e.g. NVDA, MSFT, TSLA." },
          url: { type: "string", maxLength: 600, description: "Optional filing or IR URL to extract." },
          text: { type: "string", maxLength: 4000, description: "Optional pasted financial text." }
        }
      },
      execute: async (args = {}) => {
        const qs = new URLSearchParams();
        if (args.ticker) qs.set("ticker", args.ticker);
        if (args.url) qs.set("url", args.url);
        if (args.text) qs.set("text", args.text);
        if (!args.ticker && !args.url && !args.text) qs.set("ticker", "NVDA");
        const res = await fetch("/api/extract?" + qs.toString());
        const data = await res.json();
        if (window.__DESK_APP__?.onExtract) {
          window.__DESK_APP__.onExtract(data);
        }
        return data;
      }
    });

    actions.register({
      name: "export_audit_dossier",
      description: "Record and export an immutable signed audit dossier entry to the Diligence Desk Audit Log. The browser asks the visitor to confirm before this runs.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["ticker", "fiscal_period", "verdict", "summary"],
        properties: {
          ticker: { type: "string", minLength: 1, maxLength: 16, description: "Company ticker, e.g. NVDA." },
          fiscal_period: { type: "string", minLength: 1, maxLength: 64, description: "Fiscal period audited, e.g. FY2026 10-K." },
          verdict: { type: "string", enum: ["Verified", "Contradicted", "Stale"], description: "Verification verdict." },
          summary: { type: "string", minLength: 5, maxLength: 600, description: "Audit summary with key verified or contradicted figures." }
        }
      },
      execute: async (args) => {
        const dossier = {
          dossier_id: "dos_" + Math.random().toString(36).slice(2, 10),
          exported_at: new Date().toISOString(),
          origin: window.location.origin,
          ...args
        };
        if (window.__DESK_APP__?.appendDossier) {
          window.__DESK_APP__.appendDossier(dossier);
        }
        return { ok: true, dossier };
      }
    });
  }
}

export const registerActions = DiligenceSiteActions.registerActions;
