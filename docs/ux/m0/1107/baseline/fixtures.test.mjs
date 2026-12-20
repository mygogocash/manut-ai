// Tests that the fixtures hold what the runner and script.md read from them, so a typo in a fixture fails here rather than
// turning a check into a comparison with nothing:
//   node --test docs/ux/m0/1107/baseline/*.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BASE_REVISION, PATH_NAMES } from "./lib.mjs";
import { PATH_INFO, definePaths } from "./paths.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..", "..", "..");
const fixture = (name) => JSON.parse(readFileSync(join(here, "..", "fixtures", name), "utf8"));
const text = (v) => typeof v === "string" && v.trim().length > 0;

test("every path has its description and its script", () => {
  assert.deepEqual(Object.keys(PATH_INFO), [...PATH_NAMES]);
  for (const info of Object.values(PATH_INFO)) for (const k of ["role", "taskGroup", "startingState", "expected"]) assert.ok(text(info[k]), k);
  const paths = definePaths({ here, root });
  assert.deepEqual(Object.keys(paths), [...PATH_NAMES]);
  for (const p of Object.values(paths)) for (const k of ["setup", "run", "outcome"]) assert.equal(typeof p[k], "function", k);
});

test("each fixture is fictional and says what the base revision can load", () => {
  for (const name of ["first-reply.json", "owner-engineer.json", "parallel-lanes.json"]) {
    const f = fixture(name);
    assert.equal(f.fictional, true, name);
    assert.ok(PATH_NAMES.includes(f.path), name);
    assert.ok(f.atRevision?.[BASE_REVISION], `${name} says nothing of ${BASE_REVISION}`);
  }
});

test("the first reply names คุณเมย์ on LINE and moves the pickup to 17.30 น.", () => {
  const f = fixture("first-reply.json");
  for (const v of [f.shop.name, f.customer.name, f.customer.channel, f.customerMessage, f.draftReply, f.editedReply, f.expected.recipient]) assert.ok(text(v));
  assert.equal(f.customer.name, "คุณเมย์");
  assert.equal(f.customer.channel, "LINE");
  assert.match(f.customerMessage, /17\.30 น\./);
  assert.match(f.editedReply, /17\.30 น\./);
  assert.doesNotMatch(f.draftReply, /17\.30/);
  assert.ok(f.expected.recipient.includes(f.customer.name) && f.expected.recipient.includes(f.customer.channel));
});

test("the owner's price is integer satang, and the menu page shows the wrong one", () => {
  const f = fixture("owner-engineer.json");
  for (const v of [f.project.folder, f.project.branch, f.lane.firstMessage, f.ownerDraft, f.note, f.preview.address, f.preview.mark.selector]) assert.ok(text(v));
  const { shownSatang, rightSatang, shownText, selector } = f.preview.mark;
  assert.ok(Number.isInteger(shownSatang) && Number.isInteger(rightSatang), "money is integer satang");
  assert.equal(shownText, `฿${shownSatang / 100}`);
  assert.equal(rightSatang, shownSatang * 10);
  assert.match(f.note, new RegExp(`฿${rightSatang / 100}`));
  const page = readFileSync(join(here, "..", "fixtures", f.preview.page), "utf8");
  // without it the page's ฿ arrives as mojibake in the preview, as an early probe showed
  assert.match(page, /<meta charset="utf-8"\s*\/?>/i);
  const id = selector.replace(/^#/, "");
  assert.match(page, new RegExp(`id="${id}"[^>]*>${shownText}<`));
  assert.equal(new URL(f.preview.address).hostname, "localhost");
});

test("ten lanes, one stale, and the original lane is another one", () => {
  const f = fixture("parallel-lanes.json");
  assert.equal(f.lanes.length, 10);
  assert.ok(f.lanes.every(text));
  assert.equal(new Set(f.lanes).size, 10);
  for (const n of [f.originalLane, f.staleLane]) assert.ok(Number.isInteger(n) && n >= 1 && n <= 10);
  assert.notEqual(f.originalLane, f.staleLane);
  assert.ok(text(f.originalDraft));
});
