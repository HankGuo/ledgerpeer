#!/usr/bin/env node
/**
 * configure-origins.mjs — point LedgerPeer's two sites at any pair of origins.
 *
 * Usage:
 *   node scripts/configure-origins.mjs --site-a https://ledgerpeer-desk.vercel.app --site-b https://fintruth-peer.vercel.app
 *   node scripts/configure-origins.mjs --site-a http://127.0.0.1:8081 --site-b http://127.0.0.1:8082
 *   node scripts/configure-origins.mjs --show
 *
 * What it rewrites (exact origin strings only; the Ollama preset http://127.0.0.1:11434 is never touched):
 *   Site A: app.js, site-actions.js, index.html, agent-manifest.json (allowed_peers),
 *           ledgerpeer_desk.hocon (tools / instructions), bridge/bridge-actions.js (CALLERS)
 *   Site B: index.html (link back to Site A, integration snippet text)
 * Then it runs `npm run build` so *.network.json, bridge manifests and .well-known files are regenerated,
 * and records the configured pair in origins.config.json.
 *
 * links.json is intentionally NOT rewritten: the official examples publish
 *   { "version": 1, "networks": { "<network>": {} } }
 * and cross-origin peer addresses live in the HOCON network + agent-manifest allowed_peers.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = path.join(ROOT, "origins.config.json");
const LOCAL = { siteA: "http://127.0.0.1:8081", siteB: "http://127.0.0.1:8082" };

const SITE_A_FILES = [
  "sites/diligence-desk/app.js",
  "sites/diligence-desk/site-actions.js",
  "sites/diligence-desk/index.html",
  "sites/diligence-desk/agent-manifest.json",
  "sites/diligence-desk/ledgerpeer_desk.hocon",
  "sites/diligence-desk/bridge/bridge-actions.js",
];
const SITE_B_FILES = ["sites/fintruth-peer/index.html"];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--show") out.show = true;
    else if (a === "--no-build") out.noBuild = true;
    else if (a === "--site-a" || a === "--site-b") out[a === "--site-a" ? "siteA" : "siteB"] = argv[++i];
    else if (a.startsWith("--site-a=")) out.siteA = a.slice(9);
    else if (a.startsWith("--site-b=")) out.siteB = a.slice(9);
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

function normalizeOrigin(value, label) {
  if (!value) throw new Error(`Missing ${label}`);
  let u;
  try {
    u = new URL(value);
  } catch {
    throw new Error(`${label} is not a valid URL: ${value}`);
  }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error(`${label} must use http or https`);
  if (u.username || u.password) throw new Error(`${label} must not contain credentials`);
  if ((u.pathname && u.pathname !== "/") || u.search || u.hash) {
    throw new Error(`${label} must be a bare origin (scheme://host[:port]) without a path`);
  }
  return u.origin;
}

function detectCurrent() {
  if (fs.existsSync(STATE_FILE)) {
    try {
      const s = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
      if (s.site_a && s.site_b) return { siteA: s.site_a, siteB: s.site_b };
    } catch {
      // fall through to detection
    }
  }
  const app = fs.readFileSync(path.join(ROOT, "sites/diligence-desk/app.js"), "utf8");
  const mB = app.match(/const PEER_ORIGIN = "([^"]+)"/);
  const htmlB = fs.readFileSync(path.join(ROOT, "sites/fintruth-peer/index.html"), "utf8");
  const mA = htmlB.match(/class="desk-link-chip" href="([^"]+?)\/?"/);
  return {
    siteA: mA ? new URL(mA[1]).origin : LOCAL.siteA,
    siteB: mB ? new URL(mB[1]).origin : LOCAL.siteB,
  };
}

function replaceOrigins(files, mapping) {
  const changed = [];
  for (const rel of files) {
    const full = path.join(ROOT, rel);
    const before = fs.readFileSync(full, "utf8");
    // Two-phase replacement via placeholders so swapping A<->B can never double-replace.
    let after = before;
    const entries = Object.entries(mapping).filter(([from, to]) => from !== to);
    entries.forEach(([from], idx) => {
      after = after.split(from).join(`@@LEDGERPEER_ORIGIN_${idx}@@`);
    });
    entries.forEach(([, to], idx) => {
      after = after.split(`@@LEDGERPEER_ORIGIN_${idx}@@`).join(to);
    });
    if (after !== before) {
      fs.writeFileSync(full, after, "utf8");
      changed.push(rel);
    }
  }
  return changed;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("Usage: node scripts/configure-origins.mjs --site-a <ORIGIN_A> --site-b <ORIGIN_B> [--no-build]\n       node scripts/configure-origins.mjs --show");
    return;
  }
  const current = detectCurrent();
  if (args.show) {
    console.log(JSON.stringify({ site_a: current.siteA, site_b: current.siteB }, null, 2));
    return;
  }
  const nextA = normalizeOrigin(args.siteA, "--site-a");
  const nextB = normalizeOrigin(args.siteB, "--site-b");
  if (nextA === nextB) throw new Error("Site A and Site B must be two independent origins");

  const mapping = { [current.siteA]: nextA, [current.siteB]: nextB };
  const changed = [
    ...replaceOrigins(SITE_A_FILES, mapping),
    ...replaceOrigins(SITE_B_FILES, mapping),
  ];

  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify({ site_a: nextA, site_b: nextB, updated_at: new Date().toISOString() }, null, 2) + "\n",
    "utf8",
  );

  console.log(`[configure-origins] ${current.siteA} -> ${nextA}`);
  console.log(`[configure-origins] ${current.siteB} -> ${nextB}`);
  console.log(`[configure-origins] updated ${changed.length} file(s):${changed.length ? "\n  - " + changed.join("\n  - ") : " (none)"}`);

  if (!args.noBuild) {
    execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
  }

  // Post-check: no stale references to the previous origins remain in site sources (excluding runtime/).
  const stale = [];
  for (const rel of [...SITE_A_FILES, ...SITE_B_FILES, "sites/diligence-desk/ledgerpeer_desk.network.json"]) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const old of [current.siteA, current.siteB]) {
      if (old !== nextA && old !== nextB && text.includes(old)) stale.push(`${rel} still references ${old}`);
    }
  }
  const links = JSON.parse(fs.readFileSync(path.join(ROOT, "sites/diligence-desk/links.json"), "utf8"));
  console.log(`[configure-origins] Site A links.json: ${JSON.stringify(links)}`);
  if (stale.length) {
    console.error("[configure-origins] stale references:\n  " + stale.join("\n  "));
    process.exit(1);
  }
  console.log("[configure-origins] done.");
}

try {
  main();
} catch (err) {
  console.error(`[configure-origins] error: ${err.message}`);
  process.exit(1);
}
