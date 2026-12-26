#!/usr/bin/env node
// Vercel build step: copy the static site for SITE_ROLE (desk | peer) into public/.
// Create two Vercel projects from this repo: one with SITE_ROLE=desk, one with SITE_ROLE=peer.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeRole, ROLE_INFO } from "../server/origin-handler.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const role = normalizeRole(process.env.SITE_ROLE || "desk");
const out = path.join(ROOT, "public");

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(ROLE_INFO[role].dir, out, { recursive: true });
console.log(`[vercel-prepare] SITE_ROLE=${role}: copied ${path.relative(ROOT, ROLE_INFO[role].dir)} -> public/`);
