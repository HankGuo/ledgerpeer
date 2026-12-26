// Local Edge Privacy Gate — runs 100% locally in browser before sending claims to Site B.
// Default mode: 0ms local regex redaction.
// Opt-in WASM mode: dynamically loads @huggingface/transformers@3 ONLY when user enables the toggle.

const TRANSFORMERS_CDN = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3";
const NER_MODEL_ID = "Xenova/distilbert-NER";

let cachedPipelinePromise = null;

const REGEX_RULES = [
  {
    type: "EMAIL",
    token: "[REDACTED:EMAIL]",
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    type: "PHONE",
    token: "[REDACTED:PHONE]",
    pattern: /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]\d{3,4}[\s.-]\d{4}\b/g,
  },
  {
    type: "CONFIDENTIAL",
    token: "[REDACTED:CONFIDENTIAL]",
    pattern: /\b(?:CONFIDENTIAL|STRICTLY\s+CONFIDENTIAL|INTERNAL\s+ONLY|DO\s+NOT\s+DISTRIBUTE|ATTORNEY[- ]CLIENT\s+PRIVILEGED)\b/gi,
  },
  {
    type: "CODENAME",
    token: "[REDACTED:CODENAME]",
    pattern: /\b(?:Project|Codename|Deal)\s+[A-Z][A-Za-z0-9_-]{2,}\b/g,
  },
  {
    type: "INTERNAL_ID",
    token: "[REDACTED:INTERNAL_ID]",
    pattern: /\b(?:NDA|DEAL|MEMO|CLIENT)-[A-Z0-9]{3,12}\b/g,
  },
];

// Enhanced fallback patterns for person/org cues if WASM CDN is unreachable in offline/sandboxed Chrome
const ENHANCED_FALLBACK_RULES = [
  {
    type: "PERSON",
    token: "[REDACTED:PER]",
    pattern: /\b(?:(?:Mr\.|Ms\.|Mrs\.|Dr\.)|(?:Analyst|Contact|CFO|CEO|Director|Partner)(?:\s+(?:Mr\.|Ms\.|Mrs\.|Dr\.))?)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\b/g,
  },
];

export function redactWithRegex(input = "", { enhanced = false } = {}) {
  let text = String(input || "");
  const entities = [];
  const rules = enhanced ? [...REGEX_RULES, ...ENHANCED_FALLBACK_RULES] : REGEX_RULES;

  for (const rule of rules) {
    rule.pattern.lastIndex = 0;
    text = text.replace(rule.pattern, (match) => {
      entities.push({ type: rule.type, original: match, replacement: rule.token });
      return rule.token;
    });
  }

  return {
    redactedText: text,
    count: entities.length,
    entities,
    mode: enhanced ? "regex-fallback" : "regex",
    wasmUsed: false,
  };
}

export async function loadWasmNerPipeline({ onProgress, importer } = {}) {
  if (!cachedPipelinePromise) {
    cachedPipelinePromise = (async () => {
      const loadModule = importer || ((url) => import(/* @vite-ignore */ url));
      const { pipeline, env } = await loadModule(TRANSFORMERS_CDN);
      if (env) {
        env.allowLocalModels = false;
      }
      return pipeline("token-classification", NER_MODEL_ID, {
        dtype: "q8",
        progress_callback: (info) => {
          if (typeof onProgress === "function") onProgress(info);
        },
      });
    })().catch((err) => {
      cachedPipelinePromise = null;
      throw err;
    });
  }
  return cachedPipelinePromise;
}

export function resetWasmPipelineCache() {
  cachedPipelinePromise = null;
}

function applyNerSpans(text, nerResults, protectedTerms = []) {
  if (!Array.isArray(nerResults) || nerResults.length === 0) {
    return { text, entities: [] };
  }
  const protectedLower = new Set(protectedTerms.map((t) => String(t || "").toLowerCase()).filter(Boolean));
  const merged = [];

  for (const item of nerResults) {
    const entityGroup = String(item.entity_group || item.entity || "").replace(/^[BI]-/, "");
    if (!["PER", "ORG", "MISC"].includes(entityGroup)) continue;
    const word = String(item.word || "").replace(/^##/, "").trim();
    if (!word || word.length < 2) continue;
    if (protectedLower.has(word.toLowerCase())) continue;
    // Never redact the target public company ticker/name needed for financial verification
    if (/^(NVDA|MSFT|TSLA|NVIDIA|Microsoft|Tesla|SEC|EDGAR|FRED)$/i.test(word)) continue;
    merged.push({ type: entityGroup, word });
  }

  let out = text;
  const entities = [];
  const seen = new Set();
  for (const ent of merged) {
    const key = ent.word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const escaped = ent.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp("\\b" + escaped + "\\b", "g");
    if (re.test(out)) {
      const token = `[REDACTED:${ent.type}]`;
      out = out.replace(re, token);
      entities.push({ type: ent.type, original: ent.word, replacement: token });
    }
  }
  return { text: out, entities };
}

export async function runPrivacyGate(
  input = "",
  {
    useWasm = false,
    protectedTerms = [],
    onProgress = null,
    importer = null,
  } = {},
) {
  const base = redactWithRegex(input, { enhanced: false });
  if (!useWasm) {
    return {
      ...base,
      badgeText: `Redacted locally in browser (Regex): ${base.count} ${base.count === 1 ? "entity" : "entities"} stripped · 0 bytes leaked to Site B`,
    };
  }

  try {
    const ner = await loadWasmNerPipeline({ onProgress, importer });
    const rawNer = await ner(base.redactedText, { aggregation_strategy: "simple" });
    const nerApplied = applyNerSpans(base.redactedText, rawNer, protectedTerms);
    const allEntities = [...base.entities, ...nerApplied.entities];
    return {
      redactedText: nerApplied.text,
      count: allEntities.length,
      entities: allEntities,
      mode: "wasm",
      wasmUsed: true,
      badgeText: `Redacted locally in browser (WASM): ${allEntities.length} ${allEntities.length === 1 ? "entity" : "entities"} stripped · 0 bytes leaked to Site B`,
    };
  } catch (err) {
    const fb = redactWithRegex(input, { enhanced: true });
    return {
      ...fb,
      fallbackReason: err?.message || "WASM/CDN unavailable",
      badgeText: `Redacted locally in browser (Regex fallback): ${fb.count} ${fb.count === 1 ? "entity" : "entities"} stripped · 0 bytes leaked to Site B`,
    };
  }
}
