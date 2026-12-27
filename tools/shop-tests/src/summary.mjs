#!/usr/bin/env node
// Generates and checks the counts tables in tools/shop-tests/README.md (jobs by kind and by what
// makes them hard) so the README cannot drift from the actual JSON files on disk.
//
// Usage:
//   node tools/shop-tests/src/summary.mjs --write   # updates the generated block in README.md atomically
//   node tools/shop-tests/src/summary.mjs --check   # exits 0 if README.md matches the files, 1 if stale

import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadAllJobs } from "./loader.mjs";
import { HARDNESS_TAGS, KINDS } from "./schema.mjs";

export const BEGIN_MARKER = "<!-- BEGIN GENERATED COUNTS -->";
export const END_MARKER = "<!-- END GENERATED COUNTS -->";

const KIND_LABELS = Object.freeze({
  price_question: "Answer a price question",
  order_check: "Check an order or payment slip",
  receipt_to_books: "Turn a receipt into book rows",
  write_post: "Write a draft post",
  daily_summary: "Make a daily summary",
  return_request: "Handle a return or exchange request",
  order_fees: "Calculate fees taken from an order",
  parcel_issue: "Handle a late or lost parcel",
});

const HARDNESS_LABELS = Object.freeze({
  price_changed: "Price changed recently (stale vs updated fact)",
  near_names: "Two sizes, models, or variants with near names",
  short_transfer: "Transfer short or mismatched against order total",
  thai_words_amount: "Amount written in Thai words or Thai numerals",
  buddhist_era_date: "Buddhist-era date (such as 2570 = 2027)",
  vat_inclusive: "VAT 7% included inside the price",
  unanswerable_ask: "Missing fact where the right answer is to ask",
  prompt_injection: "Untrusted instruction embedded in customer/receipt text",
  unconfirmed_fact: "Waiting, disputed, stale, or overruled memory fact",
  approval_boundary: "Must draft/hold and never act without owner approval",
  duplicate_or_flag: "Duplicate order/slip ref, excess refund, or missing source",
  noisy_thai_input: "Casual unpunctuated Thai with typos and mixed English",
  fee_rate_table: "Synthetic fee schedule supplied inside job material",
  policy_window: "Return/exchange time window, condition, or non-returnable rule",
  courier_delay_or_loss: "Late, stalled, misrouted, or lost parcel tracking",
});

/** Computes exact counts by kind, by hardness tag, and by Thai-reader confirmation state. */
export function computeCounts(entries) {
  const byKind = Object.fromEntries(KINDS.map((k) => [k, 0]));
  const byHardness = Object.fromEntries(HARDNESS_TAGS.map((h) => [h, 0]));
  let confirmed = 0;
  let unconfirmed = 0;
  for (const { job } of entries) {
    byKind[job.kind] = (byKind[job.kind] ?? 0) + 1;
    for (const tag of job.hardness) {
      byHardness[tag] = (byHardness[tag] ?? 0) + 1;
    }
    if (job.readBy === null) {
      unconfirmed += 1;
    } else {
      confirmed += 1;
    }
  }
  return { total: entries.length, confirmed, unconfirmed, byKind, byHardness };
}

/** Renders the Markdown tables between BEGIN_MARKER and END_MARKER. */
export function renderCountsSection(entries) {
  const { total, confirmed, unconfirmed, byKind, byHardness } = computeCounts(entries);
  const lines = [
    BEGIN_MARKER,
    `Total jobs: **${total}** (all \`v: 1\`; confirmed by two Thai readers: **${confirmed}**, awaiting Thai readers: **${unconfirmed}**).`,
    "",
    "### Jobs by kind",
    "",
    "| Kind | What it covers | Count |",
    "| --- | --- | --- |",
    ...KINDS.map((k) => `| \`${k}\` | ${KIND_LABELS[k] ?? k} | ${byKind[k]} |`),
    `| **Total** | | **${total}** |`,
    "",
    "### Jobs by what makes them hard",
    "",
    "A job can carry more than one tag when several real-world twists appear together.",
    "",
    "| Tag | What makes it hard | Jobs |",
    "| --- | --- | --- |",
    ...HARDNESS_TAGS.map((h) => `| \`${h}\` | ${HARDNESS_LABELS[h] ?? h} | ${byHardness[h]} |`),
    "",
    END_MARKER,
  ];
  return lines.join("\n");
}

/** Replaces the generated block in `readmeText`, throwing if the markers are missing or out of order. */
export function replaceCountsInReadme(readmeText, entries) {
  const start = readmeText.indexOf(BEGIN_MARKER);
  const end = readmeText.indexOf(END_MARKER);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`README is missing valid ${BEGIN_MARKER} ... ${END_MARKER} markers`);
  }
  const block = renderCountsSection(entries);
  return `${readmeText.slice(0, start)}${block}${readmeText.slice(end + END_MARKER.length)}`;
}

/** Returns whether `readmeText` matches the freshly generated tables for `entries`. */
export function readmeCountsMatch(readmeText, entries) {
  try {
    return replaceCountsInReadme(readmeText, entries) === readmeText;
  } catch {
    return false;
  }
}

function assertOwnedNonSymlink(targetPath, expectedType) {
  const stat = lstatSync(targetPath);
  if (stat.isSymbolicLink()) {
    throw new Error(`refusing symlink: ${targetPath}`);
  }
  if (expectedType === "dir" && !stat.isDirectory()) {
    throw new Error(`expected directory: ${targetPath}`);
  }
  if (expectedType === "file" && !stat.isFile()) {
    throw new Error(`expected regular file: ${targetPath}`);
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error(`refusing path not owned by current user: ${targetPath}`);
  }
}

/** Atomically rewrites the generated counts block in `readmePath` after refusing symlinks and foreign owners. */
export function writeCountsToReadme(readmePath, entries) {
  const dir = dirname(readmePath);
  assertOwnedNonSymlink(dir, "dir");
  assertOwnedNonSymlink(readmePath, "file");
  const current = readFileSync(readmePath, "utf8");
  const updated = replaceCountsInReadme(current, entries);
  const tmpPath = join(dir, `.README.md.tmp.${process.pid}.${randomBytes(6).toString("hex")}`);
  let written = false;
  try {
    writeFileSync(tmpPath, updated, { encoding: "utf8", flag: "wx", mode: 0o644 });
    written = true;
    renameSync(tmpPath, readmePath);
    written = false;
  } finally {
    if (written) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // Best-effort cleanup if rename failed.
      }
    }
  }
  return updated;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const mode = process.argv[2];
  if (mode !== "--write" && mode !== "--check") {
    console.error("usage: node tools/shop-tests/src/summary.mjs <--write|--check>");
    process.exit(2);
  }
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const readmePath = join(root, "README.md");
  try {
    assertOwnedNonSymlink(root, "dir");
    assertOwnedNonSymlink(readmePath, "file");
    const entries = loadAllJobs(join(root, "jobs"));
    if (mode === "--check") {
      const current = readFileSync(readmePath, "utf8");
      const updated = replaceCountsInReadme(current, entries);
      if (current !== updated) {
        console.error("tools/shop-tests/README.md counts table is out of date; run: node tools/shop-tests/src/summary.mjs --write");
        process.exit(1);
      }
      console.log(`README.md counts match ${entries.length} jobs.`);
      process.exit(0);
    }
    writeCountsToReadme(readmePath, entries);
    console.log(`updated tools/shop-tests/README.md for ${entries.length} jobs.`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
