export class AssistantMount {
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      const needsKey = !booted.engine.mockLLM
        && !booted.engine.publisherFundedLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      if (status) {
        status.textContent = needsKey
          ? "Diligence Desk runtime ready (add your BYOK / Otari key in AI model settings for live chat, or run Zero-Key Judge Mode above)."
          : "Diligence Desk agent connected.";
      }
      return booted.engine;
    } catch (err) {
      if (status) status.textContent = "Assistant could not load. Zero-Key Diligence Desk above remains fully functional.";
      console.error("Diligence Desk boot failed:", err);
      return null;
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => AssistantMount.start());
} else {
  AssistantMount.start();
}
