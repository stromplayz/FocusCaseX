#!/usr/bin/env node
/**
 * FocusCaseX-Marketplace — registry builder.
 *
 * Reads catalog.json, verifies every referenced asset exists on disk and
 * emits api/registry.json — the catalog the app's MarketplaceHub merges
 * into its in-app index (the API mediator contract: fcx.market.registry.v1).
 *
 * Usage: node scripts/build-registry.mjs
 */
import { readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const catalogPath = join(ROOT, "catalog.json");
const corePath = join(ROOT, "api", "core.json");
const registryPath = join(ROOT, "api", "registry.json");

const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
let core = null;
try {
  core = JSON.parse(readFileSync(corePath, "utf8"));
} catch {
  core = null;
}

const problems = [];

/* WorkBenches publish separately (catalog.workbenches) and ride the registry
   as their own TOP-LEVEL key — they must never appear inside the items[] feed
   below, so older APK builds never meet an unknown "workbench" kind. Same
   protection for the CapsuleBundles (catalog.bundles, kind "bundle"). */
const workbenches = Array.isArray(catalog.workbenches) ? catalog.workbenches : [];
for (const wb of workbenches) {
  if (wb.files) {
    for (const [layer, rel] of Object.entries(wb.files)) {
      const p = join(ROOT, rel);
      if (!existsSync(p)) problems.push(`${wb.id}: missing ${layer} file ${rel}`);
    }
  }
}

const bundles = Array.isArray(catalog.bundles) ? catalog.bundles : [];
const catalogCapsuleIds = new Set(
  (Array.isArray(catalog.items) ? catalog.items : [])
    .filter((it) => it && it.kind === "capsule" && it.meta && typeof it.meta.capsuleId === "string")
    .map((it) => it.meta.capsuleId)
);
for (const b of bundles) {
  if (b.files) {
    for (const [layer, rel] of Object.entries(b.files)) {
      const p = join(ROOT, rel);
      if (!existsSync(p)) problems.push(`${b.id}: missing ${layer} file ${rel}`);
    }
  }
  /* every section's capsuleIds must resolve to a capsule item in this catalog —
     a bundle that installs capsules the catalog does not carry is broken data. */
  const deduped = new Set();
  for (const section of Array.isArray(b.sections) ? b.sections : []) {
    for (const cid of Array.isArray(section.capsuleIds) ? section.capsuleIds : []) {
      deduped.add(cid);
      if (!catalogCapsuleIds.has(cid)) problems.push(`${b.id}: section "${section.title}" references capsule ${cid} not present in catalog.items`);
    }
  }
  if (typeof b.capsules === "number" && b.capsules !== deduped.size) {
    problems.push(`${b.id}: capsules count ${b.capsules} does not match ${deduped.size} deduped section ids`);
  }
  if (typeof b.pages === "number" && b.placements && typeof b.placements === "object" && !Array.isArray(b.placements) && b.pages !== Object.keys(b.placements).length) {
    problems.push(`${b.id}: pages count ${b.pages} does not match ${Object.keys(b.placements).length} placements`);
  }
}

const present = [];
for (const item of catalog.items) {
  if (item.kind === "workbench") continue;
  if (item.files) {
    for (const [layer, rel] of Object.entries(item.files)) {
      const p = join(ROOT, rel);
      if (!existsSync(p)) problems.push(`${item.id}: missing ${layer} file ${rel}`);
    }
  }
  present.push(item);
}
for (const s of catalog.snippets ?? []) {
  if (!existsSync(join(ROOT, s.file))) problems.push(`snippet ${s.id}: missing ${s.file}`);
}

const counts = {};
for (const item of present) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
counts.all = present.length;
counts.bundles = bundles.length;

/* the app-release database — every FocusCaseXDroid release with its
   version code, bundled core and changelog (releases.json at the repo
   root). Surfaced here so clients and the clinic can see exactly what
   shipped, when, and what changed. */
let releases = null;
try {
  const raw = JSON.parse(readFileSync(join(ROOT, "releases.json"), "utf8"));
  releases = Array.isArray(raw.releases) ? raw.releases : null;
} catch {
  releases = null;
}

const registry = {
  schema: "fcx.market.registry.v1",
  generatedAt: new Date().toISOString(),
  coreVersion: core?.version ?? "0.0.0",
  app: {
    name: "FocusCaseX",
    repo: "stromplayz/FocusCaseX-Android-Demo",
    ...(releases
      ? {
          latestRelease: releases[0]?.version ?? null,
          releases,
        }
      : {}),
  },
  counts,
  items: present,
  snippets: catalog.snippets ?? [],
  workbenches,
  bundles,
};

writeFileSync(registryPath, JSON.stringify(registry, null, 2) + "\n");

if (problems.length > 0) {
  console.error("REGISTRY BUILD FAILED — missing assets:");
  for (const p of problems) console.error("  -", p);
  process.exit(1);
}
console.log(`registry built: ${present.length} items + ${workbenches.length} workbenches + ${bundles.length} bundles (${JSON.stringify(counts)}) → api/registry.json`);
