import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CacheStore } from "../shared/proxy-core/cache-store.mjs";
import { RateLimiter } from "../shared/proxy-core/rate-limiter.mjs";
import { YouComProxyClient } from "../shared/proxy-core/youcom-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SITE_A_DIR = path.join(ROOT, "sites/diligence-desk");
const SITE_B_DIR = path.join(ROOT, "sites/fintruth-peer");

const PORT_A = Number(process.env.SITE_A_PORT || 8081);
const PORT_B = Number(process.env.SITE_B_PORT || 8082);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

const cacheStore = new CacheStore();
const rateLimiter = new RateLimiter();
const youcom = new YouComProxyClient({ cacheStore, rateLimiter });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        req.destroy();
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    ...extraHeaders,
  });
  res.end(body);
}

function isProtocolFile(urlPath) {
  return (
    urlPath === "/agent-manifest.json" ||
    urlPath === "/links.json" ||
    urlPath === "/agent-mcp.json" ||
    urlPath.endsWith(".network.json") ||
    urlPath.startsWith("/.well-known/") ||
    urlPath.startsWith("/bridge/")
  );
}

function createSiteServer({ name, rootDir, role }) {
  return http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(urlObj.pathname);
    const clientIp = req.socket.remoteAddress || "127.0.0.1";

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    // API routes
    if (pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        site: name,
        role,
        youcom_key_configured: youcom.hasApiKeyConfigured(),
        snapshots_available: cacheStore.listSnapshots().filter((s) => s.available).length,
        rate_limiter: rateLimiter.stats(),
      });
    }

    if (pathname === "/api/snapshots" && req.method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        site: name,
        snapshots: cacheStore.listSnapshots(),
      });
    }

    if (pathname === "/api/extract" && (req.method === "POST" || req.method === "GET")) {
      try {
        const payload = req.method === "GET"
          ? Object.fromEntries(urlObj.searchParams.entries())
          : JSON.parse((await readBody(req)) || "{}");
        const result = await youcom.extractFiling({ ...payload, ip: clientIp });
        return sendJson(res, result.ok ? 200 : 400, result);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (pathname === "/api/finance-verify" && (req.method === "POST" || req.method === "GET")) {
      try {
        const payload = req.method === "GET"
          ? Object.fromEntries(urlObj.searchParams.entries())
          : JSON.parse((await readBody(req)) || "{}");
        const result = await youcom.verifyClaim({ ...payload, ip: clientIp });
        return sendJson(res, result.ok ? 200 : 400, result);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // Static file serving
    let relPath = pathname === "/" ? "/index.html" : pathname;
    if (relPath.endsWith("/")) relPath += "index.html";
    const resolved = path.resolve(rootDir, "." + relPath);
    if (!resolved.startsWith(rootDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const headers = {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
    };
    if (isProtocolFile(pathname) || role === "peer") {
      headers["Access-Control-Allow-Origin"] = "*";
      headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
    }

    res.writeHead(200, headers);
    fs.createReadStream(resolved).pipe(res);
  });
}

const serverA = createSiteServer({ name: "diligence-desk", rootDir: SITE_A_DIR, role: "desk" });
const serverB = createSiteServer({ name: "fintruth-peer", rootDir: SITE_B_DIR, role: "peer" });

serverA.listen(PORT_A, "127.0.0.1", () => {
  console.log(`[LedgerPeer] Site A (Diligence Desk) listening on http://127.0.0.1:${PORT_A}`);
});

serverB.listen(PORT_B, "127.0.0.1", () => {
  console.log(`[LedgerPeer] Site B (FinTruth Peer)  listening on http://127.0.0.1:${PORT_B}`);
});

function shutdown() {
  serverA.close();
  serverB.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
