#!/usr/bin/env node
/**
 * Zero-Drift Lockstep Gate for dual TypeScript + Blood `grab-bcv`.
 *
 * Enforces:
 *   1. Version lockstep: package.json === package.blood === blood/cabi/package.blood
 *   2. Static table sync: blood/lib/{book_tables,para_data}.blood match TS byte-for-byte
 *   3. Blood compiler check, lint (0 findings), unit/zero-alloc tests, and VM property fuzz
 *   4. 0-import Blood WASM build (`grab_bcv_cabi`)
 *   5. Exhaustive differential parity against compiled TS `dist/index.js` (0 divergences)
 *
 * Set REQUIRE_BLOOD=1 (or CI=true) to fail if the `blood` toolchain is unavailable.
 */
import fs from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function run(cmd, args, cwd = ROOT) {
  const res = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function readBloodVersion(manifestPath) {
  const text = fs.readFileSync(manifestPath, "utf8");
  const m = text.match(/version:\s*"([^"]+)"/);
  if (!m) {
    throw new Error(`Missing version field in ${manifestPath}`);
  }
  return m[1];
}

function findBloodBin() {
  if (process.env.BLOOD_BIN && fs.existsSync(process.env.BLOOD_BIN)) {
    return process.env.BLOOD_BIN;
  }
  const which = spawnSync("which", ["blood"], { encoding: "utf8" });
  if (which.status === 0 && which.stdout.trim()) {
    return which.stdout.trim();
  }
  const defaultBin = path.join(homedir(), ".blood", "bin", "blood");
  if (fs.existsSync(defaultBin)) {
    return defaultBin;
  }
  return null;
}

// 1. Version lockstep
const tsVersion = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const rootBloodVersion = readBloodVersion(path.join(ROOT, "package.blood"));
const cabiBloodVersion = readBloodVersion(path.join(ROOT, "blood/cabi/package.blood"));

if (tsVersion !== rootBloodVersion || tsVersion !== cabiBloodVersion) {
  console.error("VERSION DRIFT DETECTED:");
  console.error(`  package.json:            ${tsVersion}`);
  console.error(`  package.blood:           ${rootBloodVersion}`);
  console.error(`  blood/cabi/package.blood: ${cabiBloodVersion}`);
  console.error("All three manifests must carry the exact same version.");
  process.exit(1);
}
console.log(`[1/5] ok: version lockstep (${tsVersion})`);

// Ensure dist/index.js exists for table check and differential parity
if (!fs.existsSync(path.join(ROOT, "dist/index.js"))) {
  console.log("Building TypeScript dist/ first...");
  run("pnpm", ["run", "build"]);
}

// 2. Table drift check
console.log("[2/5] Checking Blood static tables against compiled TS & src/para-data.json...");
run("node", ["blood/scripts/gen-tables.mjs", "--check"]);

// 3. Locate Blood compiler
const blood = findBloodBin();
const requireBlood = process.env.REQUIRE_BLOOD === "1" || process.env.CI === "true";

if (!blood) {
  if (requireBlood) {
    console.error("ERROR: Blood compiler is required (CI/REQUIRE_BLOOD=1) but was not found.");
    process.exit(1);
  }
  console.log("[3-5/5] skipped: `blood` binary not installed locally (set BLOOD_BIN or REQUIRE_BLOOD=1).");
  process.exit(0);
}

console.log(`[3/5] Running Blood check, lint, unit/zero-alloc tests & VM fuzz (${blood})...`);
run(blood, ["check"]);
run(blood, ["lint"]);
run(blood, ["test"]);
run(blood, ["test", "-k", "prop:", "--fuzz", "200", "--engine", "vm"]);

// 4. Build 0-import WASM + Native CLI for differential parity
console.log("[4/5] Building Blood 0-import WASM & Native ARM64 CLI...");
fs.mkdirSync(path.join(ROOT, "blood/build"), { recursive: true });
run(blood, [
  "build",
  "grab_bcv_cabi",
  "--release",
  "--opt",
  "3",
  "--lto",
  "thin",
  "--target",
  "wasm32-unknown-unknown",
  "--emit",
  "cdylib",
  "-o",
  "blood/build/grab_bcv.wasm",
]);
run(blood, [
  "build",
  "grab_bcv_cabi.main",
  "--release",
  "--opt",
  "3",
  "--lto",
  "full",
  "-o",
  "blood/build/grab_bcv",
]);

// 5. Exhaustive TS vs Blood differential parity gate
console.log("[5/5] Running exhaustive TypeScript vs Blood differential parity gate...");
run("node", ["blood/harness/verify-parity.mjs", "--exhaustive"]);
console.log("ok: zero-drift lockstep gate passed (TS === Blood).");
