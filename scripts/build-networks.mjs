import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const VENDORED_BUILD = path.join(ROOT, "scripts/vendor/build_network.mjs");
const WORKSPACE_BUILD = "/workspace/agentic-web-hackathon/repo/skills/agentify-website/scripts/build_network.mjs";
const BUILD_SCRIPT = process.env.BUILD_NETWORK_SCRIPT
  || (fs.existsSync(VENDORED_BUILD) ? VENDORED_BUILD : WORKSPACE_BUILD);

const targets = [
  {
    name: "Site A (Diligence Desk)",
    dir: path.join(ROOT, "sites/diligence-desk"),
    hocon: "ledgerpeer_desk.hocon",
  },
  {
    name: "Site B (FinTruth Peer)",
    dir: path.join(ROOT, "sites/fintruth-peer"),
    hocon: "fintruth_peer.hocon",
  },
];

for (const t of targets) {
  console.log(`\n=== Building ${t.name} ===`);
  execFileSync(
    process.execPath,
    [BUILD_SCRIPT, t.hocon, "--manifest", "agent-manifest.json"],
    { cwd: t.dir, stdio: "inherit" }
  );
}
console.log("\nAll networks compiled and verified cleanly.");
