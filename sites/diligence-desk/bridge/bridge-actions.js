// Read-only bridge actions exposed by Site A (never shares export_audit_dossier).
class DiligenceBridgeActions {
  static CALLERS = ["https://fintruth-peer.vercel.app"];

  static registerActions(actions) {
    actions.register({
      name: "list_snapshots",
      description: "List available benchmark snapshots on LedgerPeer Diligence Desk.",
      effect: "read",
      availability: "bridge",
      callerOrigins: DiligenceBridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {}
      },
      execute: async () => {
        const res = await fetch(new URL("../api/snapshots", import.meta.url).href);
        return await res.json();
      }
    });
  }
}

export const registerActions = DiligenceBridgeActions.registerActions;
