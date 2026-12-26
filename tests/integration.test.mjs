import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const ROOT = path.resolve(".");
const ORIGIN_A = "http://127.0.0.1:8081";
const ORIGIN_B = "http://127.0.0.1:8082";

let serverProc = null;

async function waitForHealth(url, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

test.before(async () => {
  serverProc = spawn(process.execPath, [path.join(ROOT, "server/dev-dual-origin.mjs")], {
    cwd: ROOT,
    stdio: "pipe",
  });
  await Promise.all([
    waitForHealth(`${ORIGIN_A}/api/health`),
    waitForHealth(`${ORIGIN_B}/api/health`),
  ]);
});

test.after(() => {
  if (serverProc) {
    serverProc.kill("SIGTERM");
    serverProc = null;
  }
});

test("CORS headers on protocol exports for both Origin A and Origin B", async () => {
  const checks = [
    `${ORIGIN_A}/agent-manifest.json`,
    `${ORIGIN_A}/ledgerpeer_desk.network.json`,
    `${ORIGIN_A}/links.json`,
    `${ORIGIN_A}/bridge/action-bridge.html`,
    `${ORIGIN_A}/bridge/agent-manifest.json`,
    `${ORIGIN_B}/agent-manifest.json`,
    `${ORIGIN_B}/fintruth_peer.network.json`,
    `${ORIGIN_B}/links.json`,
    `${ORIGIN_B}/bridge/action-bridge.html`,
    `${ORIGIN_B}/bridge/agent-manifest.json`,
  ];

  for (const url of checks) {
    const res = await fetch(url, { headers: { Origin: "https://caller.example" } });
    assert.equal(res.status, 200, `Expected 200 for ${url}`);
    assert.equal(
      res.headers.get("access-control-allow-origin"),
      "*",
      `Expected Access-Control-Allow-Origin: * on ${url}`,
    );
  }
});

test("Cross-origin network references and Site A links.json match Site B integration snippet 100%", async () => {
  const [siteALinksRes, siteANetRes, siteBManifestRes, siteBHtmlRes] = await Promise.all([
    fetch(`${ORIGIN_A}/links.json`),
    fetch(`${ORIGIN_A}/ledgerpeer_desk.network.json`),
    fetch(`${ORIGIN_B}/agent-manifest.json`),
    fetch(`${ORIGIN_B}/`),
  ]);

  const siteALinksText = (await siteALinksRes.text()).trim();
  const siteANet = await siteANetRes.json();
  const siteBManifest = await siteBManifestRes.json();
  const siteBHtml = await siteBHtmlRes.text();

  // Site B exports fintruth_peer and Site A references http://127.0.0.1:8082/fintruth_peer
  const exportedPeerName = siteBManifest.networks[0].name;
  assert.equal(exportedPeerName, "fintruth_peer");
  assert.ok(
    JSON.stringify(siteANet).includes(`${ORIGIN_B}/${exportedPeerName}`),
    "Site A network should reference Site B exact exported peer URL",
  );

  // Extract #links-json-snippet from Site B HTML and compare 100% identically to Site A links.json
  const match = siteBHtml.match(/<pre id="links-json-snippet">([\s\S]*?)<\/pre>/);
  assert.ok(match, "Site B HTML must contain <pre id=\"links-json-snippet\">");
  const snippetText = match[1].trim();
  assert.equal(snippetText, siteALinksText, "Site B integration snippet must match Site A links.json 100% identically");
});

test("API routes: /api/health, /api/snapshots, /api/extract, and /api/finance-verify (NVDA Contradicted, MSFT/TSLA Verified, FRED 5.02%)", async () => {
  const [healthA, healthB, snapsRes] = await Promise.all([
    fetch(`${ORIGIN_A}/api/health`).then((r) => r.json()),
    fetch(`${ORIGIN_B}/api/health`).then((r) => r.json()),
    fetch(`${ORIGIN_A}/api/snapshots`).then((r) => r.json()),
  ]);

  assert.equal(healthA.ok, true);
  assert.equal(healthA.role, "desk");
  assert.equal(healthA.snapshots_available, 3);
  assert.equal(healthB.ok, true);
  assert.equal(healthB.role, "peer");
  assert.equal(snapsRes.snapshots.length, 3);
  assert.ok(snapsRes.snapshots.every((s) => s.fred_dgs10_benchmark.includes("5.02%")));

  // /api/extract (L1 hit)
  const extRes = await fetch(`${ORIGIN_A}/api/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticker: "NVDA" }),
  }).then((r) => r.json());
  assert.equal(extRes.ok, true);
  assert.equal(extRes.source_mode, "snapshot");
  assert.equal(extRes.ticker, "NVDA");

  // /api/finance-verify on Site B: NVDA Contradicted
  const nvdaTrap = await fetch(`${ORIGIN_B}/api/finance-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ticker: "NVDA",
      claim: "NVIDIA Q3 FY2027 total revenue grew +20% YoY and Data Center revenue grew +21% YoY.",
    }),
  }).then((r) => r.json());
  assert.equal(nvdaTrap.ok, true);
  assert.equal(nvdaTrap.receipt.verdict, "Contradicted");
  assert.equal(nvdaTrap.receipt.source_mode, "snapshot");

  // /api/finance-verify on Site B: MSFT Verified
  const msftOk = await fetch(`${ORIGIN_B}/api/finance-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ticker: "MSFT",
      claim: "Microsoft filed its FY2026 Form 10-K and FY2027 Q1 Form 10-Q on SEC EDGAR.",
    }),
  }).then((r) => r.json());
  assert.equal(msftOk.ok, true);
  assert.equal(msftOk.receipt.verdict, "Verified");

  // /api/finance-verify on Site B: TSLA Verified
  const tslaOk = await fetch(`${ORIGIN_B}/api/finance-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ticker: "TSLA",
      claim: "Tesla FY2025 automotive revenue was $69.526 billion and energy generation and storage revenue was $12.771 billion.",
    }),
  }).then((r) => r.json());
  assert.equal(tslaOk.ok, true);
  assert.equal(tslaOk.receipt.verdict, "Verified");
});

test("Zero API key leakage in HTTP responses and static site files", async () => {
  const keyFile = "/workspace/youcom-api-key.txt";
  const secret = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, "utf8").trim() : "";
  if (!secret) return;

  // Check HTTP endpoints
  const endpoints = [
    `${ORIGIN_A}/`,
    `${ORIGIN_A}/api/health`,
    `${ORIGIN_A}/api/snapshots`,
    `${ORIGIN_A}/agent-manifest.json`,
    `${ORIGIN_B}/`,
    `${ORIGIN_B}/api/health`,
    `${ORIGIN_B}/api/snapshots`,
    `${ORIGIN_B}/agent-manifest.json`,
  ];
  for (const url of endpoints) {
    const text = await fetch(url).then((r) => r.text());
    assert.equal(text.includes(secret), false, `Secret leaked in HTTP response: ${url}`);
  }

  // Check all static files under sites/
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(html|js|mjs|css|json|hocon|svg|txt|md)$/i.test(entry.name)) {
        const content = fs.readFileSync(full, "utf8");
        assert.equal(content.includes(secret), false, `Secret leaked in static file: ${full}`);
      }
    }
  }
  walk(path.join(ROOT, "sites"));
});
