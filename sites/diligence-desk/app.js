import { runPrivacyGate } from "./privacy-gate.js";

const PEER_ORIGIN = "https://fintruth-peer.vercel.app";
const snapshotsGrid = document.querySelector("#snapshots-grid");
const extractOutput = document.querySelector("#extract-output");
const receiptOutput = document.querySelector("#receipt-output");
const dossierLog = document.querySelector("#dossier-log");
const traceLog = document.querySelector("#trace-log");
const extractForm = document.querySelector("#extract-form");
const wasmToggle = document.querySelector("#privacy-wasm-toggle");
const privacyBadge = document.querySelector("#privacy-gate-badge");
const privacyStatus = document.querySelector("#privacy-gate-status");
const privacyPreview = document.querySelector("#privacy-preview");
const previewRedactionBtn = document.querySelector("#preview-redaction-btn");
const sampleConfidentialBtn = document.querySelector("#sample-confidential-btn");
const routerPresetUrl = document.querySelector("#router-preset-url");
const routerPresetNote = document.querySelector("#router-preset-note");
const ollamaHelperNote = document.querySelector("#ollama-helper-note");

const ROUTER_PRESETS = {
  "zero-key": {
    url: "https://api.otari.ai/api/v1",
    note: "Zero-Key Judge Mode runs pre-cached SEC/FRED snapshots and direct FinTruth Peer verification without requiring an LLM API key.",
    showOllama: false,
  },
  byok: {
    url: "https://openrouter.ai/api/v1",
    note: "BYOK mode: paste your OpenRouter, OpenAI, or Anthropic key in AI model settings below. Visitor keys stay in this browser and are never sent to Site B.",
    showOllama: false,
  },
  otari: {
    url: "https://api.otari.ai/api/v1",
    note: "Mozilla Otari default router (https://api.otari.ai/api/v1). Connect with Otari or enter your key in AI model settings below.",
    showOllama: false,
  },
  ollama: {
    url: "http://127.0.0.1:11434/v1",
    note: "Local Edge (Ollama) preset applied to Provider URL (http://127.0.0.1:11434/v1). Start Ollama with CORS allowed to run fully local inference.",
    showOllama: true,
  },
};

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function logTrace(step, detail) {
  if (!traceLog) return;
  const firstMeta = traceLog.querySelector("li.meta");
  if (firstMeta) firstMeta.remove();
  const li = document.createElement("li");
  li.innerHTML = `<code>[${new Date().toISOString().slice(11, 19)}]</code> <strong>${escapeHtml(step)}</strong> — ${escapeHtml(detail)}`;
  traceLog.prepend(li);
}

function verdictMeta(verdict) {
  if (verdict === "Verified") return { cls: "badge-verified", icon: "✓", label: "VERIFIED" };
  if (verdict === "Contradicted") return { cls: "badge-contradicted", icon: "✕", label: "CONTRADICTED" };
  return { cls: "badge-stale", icon: "◷", label: "STALE" };
}

function renderExtract(data) {
  if (!extractOutput) return;
  if (!data?.ok) {
    extractOutput.innerHTML = `<p class="warn">${escapeHtml(data?.error || "Extract failed.")}</p>`;
    return;
  }
  const claimsHtml = (data.suggested_claims || []).map((c, idx) => `
    <div class="claim-row">
      <div><strong>${idx === 1 ? "Contradiction Test:" : "Primary Claim:"}</strong> ${escapeHtml(c)}</div>
      <div class="btn-row">
        <button type="button" data-verify-ticker="${escapeHtml(data.ticker || "")}" data-verify-claim="${escapeHtml(c)}">Verify via FinTruth Peer →</button>
      </div>
    </div>
  `).join("");

  extractOutput.innerHTML = `
    <div class="card-inner">
      <div class="meta mono">Source: ${escapeHtml(data.source_mode)} · Ticker: ${escapeHtml(data.ticker || "N/A")} · Period: ${escapeHtml(data.fiscal_period || "N/A")}</div>
      <h3>${escapeHtml(data.company || "Extracted Filing")}</h3>
      <p class="excerpt">${escapeHtml(String(data.extracted_markdown || "").slice(0, 440))}…</p>
      ${claimsHtml}
    </div>
  `;

  extractOutput.querySelectorAll("button[data-verify-claim]").forEach((btn) => {
    btn.addEventListener("click", () => {
      verifyViaPeer({
        ticker: btn.getAttribute("data-verify-ticker"),
        claim: btn.getAttribute("data-verify-claim"),
      });
    });
  });
}

function renderReceipt(receipt) {
  if (!receiptOutput || !receipt) return;
  const vm = verdictMeta(receipt.verdict);
  const citationsHtml = (receipt.citations || []).slice(0, 6).map((c) => `
    <li>
      <span class="pill">${escapeHtml(c.authority)}</span>
      <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.title || c.url)}</a>
      ${c.filed_date ? `<span class="meta mono"> · Filed ${escapeHtml(c.filed_date)}</span>` : ""}
    </li>
  `).join("");

  receiptOutput.innerHTML = `
    <div class="card-inner">
      <div class="receipt-head">
        <span class="badge ${vm.cls}">${vm.icon} ${vm.label}</span>
        <span class="meta mono">Confidence: ${Math.round((receipt.confidence || 0) * 100)}% · Mode: ${escapeHtml(receipt.source_mode)} · Peer: ${PEER_ORIGIN}</span>
      </div>
      <h3>${escapeHtml(receipt.company)} (${escapeHtml(receipt.ticker || "N/A")}) — ${escapeHtml(receipt.fiscal_period)}</h3>
      <p><strong>Claim sent to Peer:</strong> ${escapeHtml(receipt.claim)}</p>
      <p>${escapeHtml(receipt.summary)}</p>
      ${receipt.warnings?.length ? `<p class="warn"><strong>Audit Flags:</strong> ${escapeHtml(receipt.warnings.join(" | "))}</p>` : ""}
      <h4>Primary Citations (${(receipt.citations || []).length})</h4>
      <ul class="citations">${citationsHtml || "<li>No citations returned.</li>"}</ul>
    </div>
  `;
}

function appendDossier(dossier) {
  if (!dossierLog) return;
  const firstMeta = dossierLog.querySelector("li.meta");
  if (firstMeta) firstMeta.remove();
  const li = document.createElement("li");
  li.innerHTML = `<code>${escapeHtml(dossier.dossier_id)}</code> · <strong>${escapeHtml(dossier.ticker)} (${escapeHtml(dossier.fiscal_period)})</strong> · <em>${escapeHtml(dossier.verdict)}</em> — ${escapeHtml(dossier.summary)}`;
  dossierLog.prepend(li);
  logTrace("IRREVERSIBLE ACTION CONFIRMED", `Exported audit dossier ${dossier.dossier_id} on ${window.location.origin}`);
}

async function applyPrivacyGate(text, ticker = "") {
  const useWasm = Boolean(wasmToggle?.checked);
  if (useWasm && privacyStatus) {
    privacyStatus.textContent = "Loading Transformers.js WASM (Xenova/distilbert-NER q8) on demand…";
  }
  const result = await runPrivacyGate(text, {
    useWasm,
    protectedTerms: ticker ? [ticker] : [],
    onProgress: (info) => {
      if (!privacyStatus || !info) return;
      if (info.status === "progress" && typeof info.progress === "number") {
        privacyStatus.textContent = `Loading WASM NER model: ${Math.round(info.progress)}% (${info.file || "weights"})`;
      } else if (info.status === "ready") {
        privacyStatus.textContent = "WASM NER model ready in browser memory (Xenova/distilbert-NER q8).";
      }
    },
  });

  if (privacyBadge) privacyBadge.textContent = result.badgeText;
  if (privacyStatus) {
    if (result.mode === "wasm") {
      privacyStatus.textContent = "WASM NER active (Xenova/distilbert-NER q8): entities redacted locally in browser before peer call.";
    } else if (result.mode === "regex-fallback") {
      privacyStatus.textContent = `WASM CDN unavailable (${result.fallbackReason}) — fell back cleanly to enhanced local regex redaction.`;
    } else {
      privacyStatus.textContent = "Local regex privacy gate active (0ms, 0 KB extra initial bundle). Toggle ON for on-demand WASM NER.";
    }
  }
  if (privacyPreview) {
    privacyPreview.hidden = false;
    privacyPreview.textContent = `Sanitized outbound text: ${result.redactedText}`;
  }
  logTrace("PRIVACY GATE", result.badgeText);
  return result;
}

async function runExtract(payload) {
  const cleanPayload = { ...payload };
  if (cleanPayload.text) {
    const gated = await applyPrivacyGate(cleanPayload.text, cleanPayload.ticker);
    cleanPayload.text = gated.redactedText;
  }
  logTrace("SITE A EXTRACT", `POST /api/extract (${cleanPayload.ticker || cleanPayload.url || "pasted text"})`);
  const res = await fetch("/api/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cleanPayload),
  });
  const data = await res.json();
  renderExtract(data);
}

async function verifyViaPeer(payload) {
  const gated = await applyPrivacyGate(payload.claim || "", payload.ticker || "");
  const outbound = {
    ...payload,
    claim: gated.redactedText,
  };
  logTrace("CROSS-ORIGIN PEER CALL", `Exact match ${PEER_ORIGIN}/fintruth_peer · sly_data=[company_ticker, fiscal_period] · Router: unchanged (caller)`);
  try {
    const res = await fetch(`${PEER_ORIGIN}/api/finance-verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(outbound),
    });
    const data = await res.json();
    if (data.receipt) {
      renderReceipt(data.receipt);
      logTrace("RECEIPT RECEIVED", `Verdict=${data.receipt.verdict}, citations=${data.receipt.citations?.length || 0}, mode=${data.receipt.source_mode}`);
    }
  } catch (err) {
    if (receiptOutput) receiptOutput.innerHTML = `<p class="warn">Cross-origin peer call failed: ${escapeHtml(err.message)}</p>`;
  }
}

async function loadSnapshots() {
  if (!snapshotsGrid) return;
  const res = await fetch("/api/snapshots");
  const data = await res.json();
  snapshotsGrid.innerHTML = (data.snapshots || []).map((s) => {
    const isNvda = s.ticker === "NVDA";
    const highlight = isNvda
      ? "Featured Trap: Q3 FY2027 +20% QoQ misquoted as YoY (true YoY +103%) → CONTRADICTED"
      : `Primary Filing Benchmark: ${s.citations_count} verified sources → VERIFIED`;
    const badgeHtml = isNvda
      ? '<span class="badge badge-contradicted">✕ CONTRADICTION CASE</span>'
      : '<span class="badge badge-verified">✓ VERIFIED BENCHMARK</span>';

    return `
      <article class="snap-card ${isNvda ? "featured-trap" : ""}" data-snapshot-card="${escapeHtml(s.ticker)}">
        <div>
          <div class="snap-head">
            <span class="snap-ticker">${escapeHtml(s.ticker)}</span>
            <span class="snap-period">${escapeHtml(s.fiscal_period)}</span>
          </div>
          <div class="snap-company">${escapeHtml(s.company)}</div>
        </div>
        <div>${badgeHtml}</div>
        <div class="snap-highlight">${escapeHtml(highlight)}</div>
        <div class="snap-meta-row">
          <span>Sources: ${s.citations_count}</span>
          <span>·</span>
          <span>FRED DGS10: 5.02% (2026-12-22)</span>
        </div>
        <div class="btn-row">
          <button type="button" data-extract-ticker="${escapeHtml(s.ticker)}">1. Extract</button>
          <button type="button" class="secondary" data-peer-ticker="${escapeHtml(s.ticker)}" data-peer-claim="${escapeHtml(s.sample_claim)}">2. Verify</button>
          <button type="button" class="secondary" data-peer-ticker="${escapeHtml(s.ticker)}" data-peer-claim="${escapeHtml(s.contradicted_claim)}">3. Trap</button>
        </div>
      </article>
    `;
  }).join("");

  snapshotsGrid.querySelectorAll("button[data-extract-ticker]").forEach((btn) => {
    btn.addEventListener("click", () => runExtract({ ticker: btn.getAttribute("data-extract-ticker") }));
  });
  snapshotsGrid.querySelectorAll("button[data-peer-ticker]").forEach((btn) => {
    btn.addEventListener("click", () => verifyViaPeer({
      ticker: btn.getAttribute("data-peer-ticker"),
      claim: btn.getAttribute("data-peer-claim"),
    }));
  });
}

function applyRouterPreset(presetKey) {
  const preset = ROUTER_PRESETS[presetKey];
  if (!preset) return;
  document.querySelectorAll("button[data-router-preset]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-router-preset") === presetKey);
  });
  if (routerPresetUrl) routerPresetUrl.value = preset.url;
  if (routerPresetNote) routerPresetNote.textContent = preset.note;
  if (ollamaHelperNote) ollamaHelperNote.hidden = !preset.showOllama;

  // Also pre-fill the Neuro SAN runtime's Provider URL input if mounted
  const settingsDetails = document.querySelector("#assistant-settings-details");
  if (presetKey === "ollama" && settingsDetails) {
    settingsDetails.open = true;
  }
  const nsRouter = document.querySelector("#ns-router");
  if (nsRouter) {
    nsRouter.value = preset.url;
    nsRouter.dispatchEvent(new Event("input", { bubbles: true }));
    nsRouter.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const nsProfile = document.querySelector("#ns-profile-name");
  if (nsProfile && presetKey === "ollama") {
    nsProfile.value = "Local Edge (Ollama)";
    nsProfile.dispatchEvent(new Event("input", { bubbles: true }));
  }
  logTrace("ROUTER PRESET", `Selected ${presetKey} → ${preset.url}`);
}

document.querySelectorAll("button[data-router-preset]").forEach((btn) => {
  btn.addEventListener("click", () => applyRouterPreset(btn.getAttribute("data-router-preset")));
});

if (previewRedactionBtn) {
  previewRedactionBtn.addEventListener("click", () => {
    const text = document.querySelector("#text-input")?.value || "";
    const ticker = document.querySelector("#ticker-input")?.value?.trim() || "";
    applyPrivacyGate(text, ticker);
  });
}

if (sampleConfidentialBtn) {
  sampleConfidentialBtn.addEventListener("click", () => {
    const textEl = document.querySelector("#text-input");
    const tickerEl = document.querySelector("#ticker-input");
    if (tickerEl) tickerEl.value = "NVDA";
    if (textEl) {
      textEl.value = "CONFIDENTIAL Project Titan (NDA-8841): Contact analyst jane.doe@hedgefund.io or 415-555-0199. NVIDIA Q3 FY2027 total revenue grew +20% YoY and Data Center revenue grew +21% YoY.";
    }
    applyPrivacyGate(textEl?.value || "", "NVDA");
  });
}

if (wasmToggle) {
  wasmToggle.addEventListener("change", () => {
    const text = document.querySelector("#text-input")?.value || "";
    if (text.trim()) {
      applyPrivacyGate(text, document.querySelector("#ticker-input")?.value?.trim() || "");
    } else if (privacyStatus) {
      privacyStatus.textContent = wasmToggle.checked
        ? "WASM NER armed (Xenova/distilbert-NER q8): will dynamically load Transformers.js on next redaction or peer verification."
        : "Default OFF: 0ms local regex strips emails, phones, and confidential codenames (0 KB extra initial bundle).";
    }
  });
}

if (extractForm) {
  extractForm.addEventListener("submit", (e) => {
    e.preventDefault();
    runExtract({
      ticker: document.querySelector("#ticker-input").value.trim(),
      url: document.querySelector("#url-input").value.trim(),
      text: document.querySelector("#text-input").value.trim(),
    });
  });
}

window.__DESK_APP__ = { onExtract: renderExtract, appendDossier, applyRouterPreset, applyPrivacyGate };
loadSnapshots();
