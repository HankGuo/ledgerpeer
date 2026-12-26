#!/usr/bin/env node
/**
 * prod-server.mjs — single-origin production server for LedgerPeer.
 *
 * Run one process per origin:
 *   SITE_ROLE=desk PORT=8080 node server/prod-server.mjs     # Site A · Diligence Desk
 *   SITE_ROLE=peer PORT=8080 node server/prod-server.mjs     # Site B · FinTruth Peer
 *
 * Serves that origin's static site plus the backend proxy routes:
 *   GET  /api/health
 *   GET  /api/snapshots
 *   GET|POST /api/extract
 *   GET|POST /api/finance-verify
 *
 * Access-Control-Allow-Origin: * is sent on every /api/* route and on all public
 * protocol files (agent-manifest.json, links.json, agent-mcp.json, *.network.json,
 * /.well-known/*, /bridge/*). The You.com key is read only from the YOUCOM_API_KEY
 * environment variable (or YOUCOM_API_KEY_FILE) and is never sent to the browser.
 *
 * Put it behind Caddy / nginx for automatic HTTPS (see deploy/Caddyfile.example).
 */
import http from "node:http";
import { createOriginHandler, normalizeRole, ROLE_INFO } from "./origin-handler.mjs";

const role = normalizeRole(process.env.SITE_ROLE || "desk");
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || "0.0.0.0";

const server = http.createServer(createOriginHandler({ role }));
server.requestTimeout = 320_000;
server.headersTimeout = 65_000;

server.listen(port, host, () => {
  console.log(`[LedgerPeer] ${ROLE_INFO[role].label} production server listening on http://${host}:${port} (SITE_ROLE=${role})`);
});

function shutdown(signal) {
  console.log(`[LedgerPeer] ${signal} received, shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
