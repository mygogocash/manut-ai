#!/usr/bin/env node
// Generates and checks the counts tables in tools/shop-tests/README.md (jobs by kind and by what
// makes them hard) so the README cannot drift from the actual JSON files on disk.
//
// Usage:
//   node tools/shop-tests/src/summary.mjs --write   # updates the generated block in README.md atomically
//   node tools/shop-tests/src/summary.mjs --check   # exits 0 if README.md matches the files, 1 if stale

import { lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

/** Computes exact counts by kind and by hardness tag from loaded job entries. */
export function computeCounts(entries) {
  const byKind = Object.fromEntries(KINDS.map((k) => [k, 0]));
  const byHardness = Object.fromEntries(HARDNESS_TAGS.map((h) => [h, 0]));
  for (const { job } of entries) {
    byKind[job.kind] = (byKind[job.kind] ?? 0) + 1;
    for (const tag of job.hardness) {
      byHardness[tag] = (byHardness[tag] ?? 0) + 1;
    }
  }
  return { total: entries.length, byKind, byHardness };
}

/** Renders the Markdown tables between BEGIN_MARKER and END_MARKER. */
export function renderCountsSection(entries) {
  const { total, byKind, byHardness } = computeCounts(entries);
  const lines = [
    BEGIN_MARKER,
    `Total jobs: **${total}** (every job has \`v: 1\` and \`readBy: null\` until two Thai readers confirm it apart from each other).`,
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const mode = process.argv[2];
  if (mode !== "--write" && mode !== "--check") {
    console.error("usage: node tools/shop-tests/src/summary.mjs <--write|--check>");
    process.exit(2);
  }
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const readmePath = join(root, "README.md");
  const stat = lstatSync(readmePath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    console.error(`refusing symlink or non-file: ${readmePath}`);
    process.exit(1);
  }
  const entries = loadAllJobs(join(root, "jobs"));
  const current = readFileSync(readmePath, "utf8");
  const updated = replaceCountsInReadme(current, entries);

  if (mode === "--check") {
    if (current !== updated) {
      console.error("tools/shop-tests/README.md counts table is out of date; run: node tools/shop-tests/src/summary.mjs --write");
      process.exit(1);
    }
    console.log(`README.md counts match ${entries.length} jobs.`);
    process.exit(0);
  }

  const tmpPath = join(root, `.README.md.tmp.${process.pid}`);
  writeFileSync(tmpPath, updated, "utf8");
  renameSync(tmpPath, readmePath);
  console.log(`updated tools/shop-tests/README.md for ${entries.length} jobs.`);
}
