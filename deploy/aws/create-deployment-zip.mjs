#!/usr/bin/env node
/**
 * Build lee-by-kart-aws-deploy.zip for AWS EC2 / Elastic Beanstalk.
 *
 * Usage (from app root):
 *   node deploy/aws/create-deployment-zip.mjs
 *   node deploy/aws/create-deployment-zip.mjs --out=../lee-by-kart-aws-deploy.zip
 */
import { existsSync, mkdirSync, statSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(__dirname, "../..");

const outArg = process.argv.find((a) => a.startsWith("--out="));
const OUT = resolve(
  APP_ROOT,
  outArg ? outArg.slice("--out=".length) : join("..", "lee-by-kart-aws-deploy.zip"),
);

const EXCLUDES = [
  "node_modules",
  ".next",
  ".git",
  ".github",
  ".vercel",
  ".cursor",
  ".aws-deploy-stage",
  "coverage",
  "playwright-report",
  "test-results",
  "tests",
  ".env",
  ".env.local",
  ".env.production",
  ".env.development",
  "atlas-credentials.env",
  "tsconfig.tsbuildinfo",
  "*.zip",
  "*.log",
];

console.log("Lee by Kart — packing AWS deployment zip");
console.log(`  root: ${APP_ROOT}`);
console.log(`  out:  ${OUT}`);

mkdirSync(dirname(OUT), { recursive: true });
if (existsSync(OUT)) rmSync(OUT, { force: true });

const excludeFlags = EXCLUDES.flatMap((p) => ["--exclude", p]);

// Windows 10+ and macOS/Linux ship tar. -a picks zip from the .zip extension.
const result = spawnSync(
  "tar",
  ["-a", "-cf", OUT, ...excludeFlags, "-C", APP_ROOT, "."],
  { stdio: "inherit", shell: false },
);

if (result.error || result.status !== 0 || !existsSync(OUT)) {
  console.error("Failed to create zip with tar.", result.error || `exit ${result.status}`);
  process.exit(1);
}

const mb = (statSync(OUT).size / (1024 * 1024)).toFixed(1);
console.log(`Created ${OUT} (${mb} MB)`);
console.log("Next: see docs/AWS_DEPLOYMENT.md");
