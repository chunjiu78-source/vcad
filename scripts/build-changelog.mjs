#!/usr/bin/env node

/**
 * Aggregate `changelog/entries/*.json` into a single `CHANGELOG.json` at the
 * repo root.
 *
 * Each entry lives in its own file so concurrent PRs don't fight over a
 * shared array. The rolled-up `CHANGELOG.json` is generated on demand and is
 * gitignored — it exists only so existing consumers (`@vcad/core` static
 * import, the docs site, release tooling) don't need to know about the
 * underlying directory layout.
 *
 * Sort order: newest first, by `date` descending then `id` descending so two
 * entries on the same day are stable.
 */

import { readFileSync, writeFileSync, readdirSync, lstatSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath, pathToFileURL } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const entriesDir = join(root, "changelog", "entries");
const outFile = join(root, "CHANGELOG.json");

export function loadEntries() {
  const files = readdirSync(entriesDir).filter((f) => f.endsWith(".json"));
  const entries = files.map((f) => {
    const path = join(entriesDir, f);
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch (err) {
      throw new Error(`Failed to parse ${path}: ${err.message}`);
    }
  });
  entries.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  });
  return entries;
}

export function buildChangelog() {
  return {
    $schema: "./changelog.schema.json",
    entries: loadEntries(),
  };
}

// When run directly, write the rolled-up file.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = buildChangelog();
  const json = JSON.stringify(data, null, 2) + "\n";
  writeFileSync(outFile, json);
  // Windows checkouts without symlink support materialize packages/core/src/CHANGELOG.json
  // as a plain text file containing the symlink target; keep it populated with JSON.
  const coreChangelog = join(root, "packages", "core", "src", "CHANGELOG.json");
  if (existsSync(coreChangelog) && !lstatSync(coreChangelog).isSymbolicLink()) {
    writeFileSync(coreChangelog, json);
  }
  console.log(`[changelog] wrote ${data.entries.length} entries to CHANGELOG.json`);
}
