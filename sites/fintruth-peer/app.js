const receiptOutput = document.querySelector("#receipt-output");
const snapshotsGrid = document.querySelector("#snapshots-grid");
const verifyForm = document.querySelector("#verify-form");
const copyLinksBtn = document.querySelector("#copy-links-btn");
const linksSnippetEl = document.querySelector("#links-json-snippet");

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function verdictMeta(verdict) {
  if (verdict === "Verified") return { cls: "badge-verified", icon: "✓", label: "VERIFIED" };
  if (verdict === "Contradicted") return { cls: "badge-contradicted", icon: "✕", label: "CONTRADICTED" };
  return { cls: "badge-stale", icon: "◷", label: "STALE" };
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
    <div class="receipt-card">
      <div class="receipt-head">
        <span class="badge ${vm.cls}">${vm.icon} ${vm.label}</span>
        <span class="meta mono">Confidence: ${Math.round((receipt.confidence || 0) * 100)}% · Mode: ${escapeHtml(receipt.source_mode)} · ID: ${escapeHtml(receipt.receipt_id)}</span>
      </div>
      <h3>${escapeHtml(receipt.company)} (${escapeHtml(receipt.ticker || "N/A")}) — ${escapeHtml(receipt.fiscal_period)}</h3>
      <p><strong>Claim:</strong> ${escapeHtml(receipt.claim)}</p>
      <p class="summary">${escapeHtml(receipt.summary)}</p>
      ${receipt.warnings?.length ? `<p class="warn"><strong>Audit Flags:</strong> ${escapeHtml(receipt.warnings.join(" | "))}</p>` : ""}
      <h4>Primary Citations (${(receipt.citations || []).length})</h4>
      <ul class="citations">${citationsHtml || "<li>No citations returned.</li>"}</ul>
    </div>
  `;
}

async function runVerify(payload) {
  if (receiptOutput) receiptOutput.innerHTML = "<p class='meta'>Verifying against primary SEC EDGAR / S&amp;P / FRED filings…</p>";
  const res = await fetch("/api/finance-verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (data.receipt) {
    renderReceipt(data.receipt);
  } else if (receiptOutput) {
    receiptOutput.innerHTML = `<p class="warn">${escapeHtml(data.error || "Verification failed.")}</p>`;
  }
}

async function loadSnapshots() {
  if (!snapshotsGrid) return;
  try {
    const res = await fetch("/api/snapshots");
    const data = await res.json();
    snapshotsGrid.innerHTML = (data.snapshots || []).map((s) => `
      <article class="snap-card" data-snapshot-card="${escapeHtml(s.ticker)}">
        <div>
          <div class="snap-head">
            <span class="snap-ticker">${escapeHtml(s.ticker)}</span>
            <span class="snap-period">${escapeHtml(s.fiscal_period)}</span>
          </div>
          <p class="meta">${escapeHtml(s.company)} · ${s.citations_count} primary sources · FRED DGS10: 5.02%</p>
        </div>
        <div class="btn-row">
          <button type="button" data-ticker="${escapeHtml(s.ticker)}" data-claim="${escapeHtml(s.sample_claim)}">Verify True Claim</button>
          <button type="button" class="secondary" data-ticker="${escapeHtml(s.ticker)}" data-claim="${escapeHtml(s.contradicted_claim)}">Test Contradiction</button>
        </div>
      </article>
    `).join("");

    snapshotsGrid.querySelectorAll("button[data-ticker]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ticker = btn.getAttribute("data-ticker");
        const claim = btn.getAttribute("data-claim");
        document.querySelector("#claim-input").value = claim;
        document.querySelector("#ticker-input").value = ticker;
        runVerify({ ticker, claim });
      });
    });
  } catch (err) {
    snapshotsGrid.innerHTML = `<p class="warn">Failed to load snapshots: ${escapeHtml(err.message)}</p>`;
  }
}

if (verifyForm) {
  verifyForm.addEventListener("submit", (e) => {
    e.preventDefault();
    runVerify({
      ticker: document.querySelector("#ticker-input").value.trim(),
      fiscal_period: document.querySelector("#period-input").value.trim(),
      claim: document.querySelector("#claim-input").value.trim(),
    });
  });
}

if (copyLinksBtn && linksSnippetEl) {
  copyLinksBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(linksSnippetEl.textContent || "");
      copyLinksBtn.textContent = "Copied ✓";
      setTimeout(() => { copyLinksBtn.textContent = "Copy links.json"; }, 1800);
    } catch {
      copyLinksBtn.textContent = "Select & Copy";
    }
  });
}

window.__FINTRUTH_APP__ = { onReceipt: renderReceipt };
loadSnapshots();
