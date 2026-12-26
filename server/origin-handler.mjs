import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CacheStore } from "../shared/proxy-core/cache-store.mjs";
import { RateLimiter } from "../shared/proxy-core/rate-limiter.mjs";
import { YouComProxyClient } from "../shared/proxy-core/youcom-client.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const ROLE_INFO = {
  desk: { name: "diligence-desk", label: "Site A (Diligence Desk)", dir: path.join(ROOT, "sites/diligence-desk") },
  peer: { name: "fintruth-peer", label: "Site B (FinTruth Peer)", dir: path.join(ROOT, "sites/fintruth-peer") },
};

export function normalizeRole(value) {
  const v = String(value || "desk").trim().toLowerCase();
  if (["desk", "a", "site-a", "diligence-desk", "ledgerpeer-desk", "ledgerpeer_desk"].includes(v)) return "desk";
  if (["peer", "b", "site-b", "fintruth-peer", "fintruth_peer"].includes(v)) return "peer";
  throw new Error(`Unknown SITE_ROLE "${value}" (expected desk or peer)`);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2",
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

let services = null;
function getServices() {
  if (!services) {
    const cacheStore = new CacheStore();
    const rateLimiter = new RateLimiter();
    services = { cacheStore, rateLimiter, youcom: new YouComProxyClient({ cacheStore, rateLimiter }) };
  }
  return services;
}

export function isProtocolFile(urlPath) {
  return (
    urlPath === "/agent-manifest.json" ||
    urlPath === "/links.json" ||
    urlPath === "/agent-mcp.json" ||
    urlPath.endsWith(".network.json") ||
    urlPath.startsWith("/.well-known/") ||
    urlPath.startsWith("/bridge/")
  );
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") return Promise.resolve(req.body);
    if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body.toString("utf8"));
    return Promise.resolve(JSON.stringify(req.body));
  }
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

function clientIpOf(req) {
  const fwd = req.headers?.["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) return fwd.split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}

/** Handle /api/* routes. Returns true when the request was handled. */
export async function handleApi(req, res, { role, pathname, urlObj }) {
  const { cacheStore, rateLimiter, youcom } = getServices();
  const info = ROLE_INFO[role];
  const clientIp = clientIpOf(req);

  if (pathname === "/api/health" && (req.method === "GET" || req.method === "HEAD")) {
    sendJson(res, 200, {
      ok: true,
      site: info.name,
      role,
      youcom_key_configured: youcom.hasApiKeyConfigured(),
      snapshots_available: cacheStore.listSnapshots().filter((s) => s.available).length,
      rate_limiter: rateLimiter.stats(),
    });
    return true;
  }

  if (pathname === "/api/snapshots" && (req.method === "GET" || req.method === "HEAD")) {
    sendJson(res, 200, { ok: true, site: info.name, snapshots: cacheStore.listSnapshots() });
    return true;
  }

  if (pathname === "/api/extract" && (req.method === "POST" || req.method === "GET")) {
    try {
      const payload = req.method === "GET"
        ? Object.fromEntries(urlObj.searchParams.entries())
        : JSON.parse((await readBody(req)) || "{}");
      const result = await youcom.extractFiling({ ...payload, ip: clientIp });
      sendJson(res, result.ok ? 200 : 400, result);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return true;
  }

  if (pathname === "/api/finance-verify" && (req.method === "POST" || req.method === "GET")) {
    try {
      const payload = req.method === "GET"
        ? Object.fromEntries(urlObj.searchParams.entries())
        : JSON.parse((await readBody(req)) || "{}");
      const result = await youcom.verifyClaim({ ...payload, ip: clientIp });
      sendJson(res, result.ok ? 200 : 400, result);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return true;
  }

  if (pathname.startsWith("/api/")) {
    sendJson(res, 404, { ok: false, error: "Unknown API route" });
    return true;
  }
  return false;
}

/** Node HTTP request handler for one origin (static site + API). */
export function createOriginHandler({ role }) {
  const info = ROLE_INFO[role];
  const rootDir = info.dir;

  return async (req, res) => {
    let urlObj;
    let pathname;
    try {
      urlObj = new URL(req.url || "/", "http://localhost");
      pathname = decodeURIComponent(urlObj.pathname);
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS);
      res.end();
      return;
    }

    try {
      if (await handleApi(req, res, { role, pathname, urlObj })) return;
    } catch {
      sendJson(res, 500, { ok: false, error: "Internal error" });
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }

    let relPath = pathname === "/" ? "/index.html" : pathname;
    if (relPath.endsWith("/")) relPath += "index.html";
    const resolved = path.resolve(rootDir, "." + relPath);
    const segments = relPath.split("/");
    if (!resolved.startsWith(rootDir + path.sep) || segments.some((s) => s.startsWith(".") && s !== ".well-known")) {
      res.writeHead(resolved.startsWith(rootDir + path.sep) ? 404 : 403);
      res.end("Not Found");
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
      "X-Content-Type-Options": "nosniff",
    };
    if (isProtocolFile(pathname) || role === "peer") {
      headers["Access-Control-Allow-Origin"] = "*";
      headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
    }
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(resolved).pipe(res);
  };
}
