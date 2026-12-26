// Shared Vercel serverless adapter: serves one LedgerPeer API route for the origin
// selected by SITE_ROLE (desk | peer). Set SITE_ROLE=peer on the FinTruth Peer project.
import { handleApi, normalizeRole } from "../../server/origin-handler.mjs";

export function makeApiRoute(routePath) {
  return async function handler(req, res) {
    const role = normalizeRole(process.env.SITE_ROLE || "desk");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    const urlObj = new URL(req.url || routePath, "http://localhost");
    // On Vercel the rewritten path may differ; pin it to the route this function serves.
    urlObj.pathname = routePath;
    await handleApi(req, res, { role, pathname: routePath, urlObj });
  };
}
