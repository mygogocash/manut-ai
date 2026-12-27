// Verifies that tools/shop-tests/README.md's generated counts tables equal the actual job files on disk.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadAllJobs } from "../src/loader.mjs";
import {
  BEGIN_MARKER,
  END_MARKER,
  computeCounts,
  readmeCountsMatch,
  renderCountsSection,
  writeCountsToReadme,
} from "../src/summary.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const README_PATH = join(ROOT, "README.md");
const ALL = loadAllJobs(join(ROOT, "jobs"));

describe("README counts table stays in sync with job files", () => {
  it("matches the live job counts by kind and by what makes them hard", () => {
    const readme = readFileSync(README_PATH, "utf8");
    assert.equal(
      readmeCountsMatch(readme, ALL),
      true,
      "tools/shop-tests/README.md counts table is stale; run: node tools/shop-tests/src/summary.mjs --write",
    );

    const counts = computeCounts(ALL);
    assert.equal(counts.total, 100);
    assert.equal(counts.confirmed, 0);
    assert.equal(counts.unconfirmed, 100);
    assert.equal(counts.byKind.price_question, 14);
    assert.equal(counts.byKind.order_check, 14);
    assert.equal(counts.byKind.receipt_to_books, 14);
    assert.equal(counts.byKind.write_post, 14);
    assert.equal(counts.byKind.daily_summary, 14);
    assert.equal(counts.byKind.return_request, 10);
    assert.equal(counts.byKind.order_fees, 10);
    assert.equal(counts.byKind.parcel_issue, 10);
  });

  it("mutant check: fails if any count in README drifts or markers are missing", () => {
    const readme = readFileSync(README_PATH, "utf8");
    const staleCount = readme.replace("Total jobs: **100**", "Total jobs: **99**");
    assert.notEqual(staleCount, readme);
    assert.equal(readmeCountsMatch(staleCount, ALL), false);
    assert.equal(readmeCountsMatch("# README without markers\n", ALL), false);
    assert.ok(renderCountsSection(ALL).includes("| `order_fees` |"));
  });

  it("writeCountsToReadme updates a regular file atomically and refuses symlinks", () => {
    const dir = mkdtempSync(join(tmpdir(), "shop-tests-readme-"));
    try {
      const target = join(dir, "README.md");
      writeFileSync(target, `# Demo\n\n${BEGIN_MARKER}\nstale\n${END_MARKER}\n`, "utf8");
      writeCountsToReadme(target, ALL);
      const written = readFileSync(target, "utf8");
      assert.equal(readmeCountsMatch(written, ALL), true);

      const link = join(dir, "LINK.md");
      symlinkSync(target, link);
      assert.throws(() => writeCountsToReadme(link, ALL), /refusing symlink/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
