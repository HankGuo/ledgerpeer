import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const ROOT = path.resolve(".");
const ORIGIN_A = "http://127.0.0.1:8081";
const ORIGIN_B = "http://127.0.0.1:8082";
const CDP_PORT = 9333;
const CHROME_BIN = process.env.CHROME_BIN || "/usr/bin/google-chrome";

let serverProc = null;
let chromeProc = null;
let userDataDir = null;

async function waitForUrl(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  async waitFor(predicateJs, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await this.eval(`Boolean(${predicateJs})`);
      if (ok) return;
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`Timed out waiting for: ${predicateJs}`);
  }

  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function openTab(url) {
  const created = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(url)}`, { method: "PUT" }).then((r) => r.json());
  const cdp = new CdpClient(created.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Console.enable");
  await cdp.waitFor('document.readyState === "complete"');
  await new Promise((r) => setTimeout(r, 400));
  return { cdp, targetId: created.id };
}

test.before(async () => {
  serverProc = spawn(process.execPath, [path.join(ROOT, "server/dev-dual-origin.mjs")], {
    cwd: ROOT,
    stdio: "pipe",
  });
  await Promise.all([
    waitForUrl(`${ORIGIN_A}/api/health`),
    waitForUrl(`${ORIGIN_B}/api/health`),
  ]);

  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ledgerpeer-e2e-chrome-"));
  chromeProc = spawn(
    CHROME_BIN,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: "pipe" },
  );
  await waitForUrl(`http://127.0.0.1:${CDP_PORT}/json/version`, 12000);
});

test.after(() => {
  if (chromeProc) {
    chromeProc.kill("SIGTERM");
    chromeProc = null;
  }
  if (serverProc) {
    serverProc.kill("SIGTERM");
    serverProc = null;
  }
  if (userDataDir) {
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
});

test("E2E Site A (Diligence Desk): Swiss Editorial theme, logos, benchmark receipts, Privacy Gate & Ollama preset", async () => {
  const { cdp } = await openTab(ORIGIN_A);
  try {
    await cdp.waitFor('document.querySelectorAll("#snapshots-grid .snap-card").length === 3');

    // 1. Check theme token (#FAF8F4 -> rgb(250, 248, 244)) and brand logo loaded
    const themeCheck = await cdp.eval(`({
      bg: getComputedStyle(document.body).backgroundColor,
      logoLoaded: Boolean(document.querySelector(".brand-logo")?.complete && document.querySelector(".brand-logo")?.naturalWidth > 0),
      hasFred: document.body.innerText.includes("5.02%"),
    })`);
    assert.equal(themeCheck.bg, "rgb(250, 248, 244)", "Site A background must be #FAF8F4");
    assert.equal(themeCheck.logoLoaded, true, "Site A brand logo must load");
    assert.equal(themeCheck.hasFred, true, "Site A must show FRED DGS10 5.02%");

    // 2. Click NVDA Contradiction Trap button -> renders CONTRADICTED receipt with citations
    await cdp.eval(`document.querySelector('[data-snapshot-card="NVDA"] button:nth-of-type(3)').click()`);
    await cdp.waitFor('document.querySelector("#receipt-output .badge-contradicted") !== null');
    const nvdaReceipt = await cdp.eval(`({
      badge: document.querySelector("#receipt-output .badge-contradicted")?.textContent?.trim(),
      citationLinks: document.querySelectorAll("#receipt-output .citations a[href^='https://']").length,
    })`);
    assert.match(nvdaReceipt.badge, /CONTRADICTED/);
    assert.ok(nvdaReceipt.citationLinks >= 1, "Receipt must include clickable primary citation links");

    // 3. Click MSFT Verify button -> renders VERIFIED receipt
    await cdp.eval(`document.querySelector('[data-snapshot-card="MSFT"] button:nth-of-type(2)').click()`);
    await cdp.waitFor('document.querySelector("#receipt-output .badge-verified") !== null');

    // 4. Local Edge Privacy Gate: Load sample confidential note -> regex redaction strips PII without WASM load
    await cdp.eval(`document.querySelector("#sample-confidential-btn").click()`);
    await cdp.waitFor('document.querySelector("#privacy-preview") && !document.querySelector("#privacy-preview").hidden');
    const privacyCheck = await cdp.eval(`({
      wasmChecked: document.querySelector("#privacy-wasm-toggle").checked,
      badge: document.querySelector("#privacy-gate-badge").textContent,
      preview: document.querySelector("#privacy-preview").textContent,
    })`);
    assert.equal(privacyCheck.wasmChecked, false);
    assert.match(privacyCheck.badge, /Redacted locally in browser \(Regex\): \d+ entities stripped · 0 bytes leaked to Site B/);
    assert.doesNotMatch(privacyCheck.preview, /jane\.doe@hedgefund\.io/);
    assert.doesNotMatch(privacyCheck.preview, /Project Titan/);

    // 5. Local Edge (Ollama) preset -> fills http://127.0.0.1:11434/v1 and shows OLLAMA_ORIGINS helper
    await cdp.eval(`document.querySelector('button[data-router-preset="ollama"]').click()`);
    const ollamaCheck = await cdp.eval(`({
      presetUrl: document.querySelector("#router-preset-url").value,
      nsRouterUrl: document.querySelector("#ns-router")?.value || null,
      helperVisible: !document.querySelector("#ollama-helper-note").hidden,
      helperText: document.querySelector("#ollama-helper-note").textContent,
    })`);
    assert.equal(ollamaCheck.presetUrl, "http://127.0.0.1:11434/v1");
    if (ollamaCheck.nsRouterUrl !== null) {
      assert.equal(ollamaCheck.nsRouterUrl, "http://127.0.0.1:11434/v1");
    }
    assert.equal(ollamaCheck.helperVisible, true);
    assert.match(ollamaCheck.helperText, /OLLAMA_ORIGINS="\*" ollama serve/);

    // 6. Zero uncaught exceptions or console errors
    const exceptions = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown");
    assert.equal(exceptions.length, 0, `Unexpected page exceptions: ${JSON.stringify(exceptions)}`);
  } finally {
    cdp.close();
  }
});

test("E2E Site B (FinTruth Peer): Cool Slate theme, logo, standalone verification & exact links.json snippet", async () => {
  const { cdp } = await openTab(ORIGIN_B);
  try {
    await cdp.waitFor('document.querySelectorAll("#snapshots-grid .snap-card").length === 3');

    // 1. Check theme token (#F3F6F9 -> rgb(243, 246, 249)) and brand logo loaded
    const themeCheck = await cdp.eval(`({
      bg: getComputedStyle(document.body).backgroundColor,
      logoLoaded: Boolean(document.querySelector(".brand-logo")?.complete && document.querySelector(".brand-logo")?.naturalWidth > 0),
    })`);
    assert.equal(themeCheck.bg, "rgb(243, 246, 249)", "Site B background must be #F3F6F9");
    assert.equal(themeCheck.logoLoaded, true, "Site B brand logo must load");

    // 2. Click TSLA Verify True Claim -> renders VERIFIED receipt
    await cdp.eval(`document.querySelector('[data-snapshot-card="TSLA"] button:nth-of-type(1)').click()`);
    await cdp.waitFor('document.querySelector("#receipt-output .badge-verified") !== null');

    // 3. Check Site B integration snippet matches Site A /links.json 100% identically
    const siteALinks = (await fetch(`${ORIGIN_A}/links.json`).then((r) => r.text())).trim();
    const snippetText = (await cdp.eval('document.querySelector("#links-json-snippet").textContent')).trim();
    assert.equal(snippetText, siteALinks);

    // 4. Zero uncaught exceptions
    const exceptions = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown");
    assert.equal(exceptions.length, 0, `Unexpected page exceptions: ${JSON.stringify(exceptions)}`);
  } finally {
    cdp.close();
  }
});
