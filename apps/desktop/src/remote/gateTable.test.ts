// The shell's gate (item 206, src-tauri/src/remote_gate.rs) decides with the request table compiled into it from
// `remote_gate_table.json`. This test is what keeps that file the table `levels.ts` has: it fails when the two differ,
// and `UPDATE_GATE_TABLE=1` writes the file again from the table (then run the Rust tests, which read it).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { REQUEST_TABLE, STAYS_ON_MACHINE, type Rule } from "./levels";

const FILE = fileURLToPath(new URL("../../src-tauri/src/remote_gate_table.json", import.meta.url));

const ruleOf = (r: Rule) => ({ level: r.level, permission: r.permission, passkey: r.passkey });

/** The table as the shell reads it: each row's rule, with its `no` and `own` forms only where it has them, names sorted
 *  so the file changes only when the table does. */
function gateTable(): string {
  const requests: Record<string, unknown> = {};
  for (const name of [...REQUEST_TABLE.keys()].sort()) {
    const row = REQUEST_TABLE.get(name)!;
    requests[name] = { ...ruleOf(row), ...(row.no ? { no: ruleOf(row.no) } : {}), ...(row.own ? { own: ruleOf(row.own) } : {}) };
  }
  return `${JSON.stringify({ requests, stays: [...STAYS_ON_MACHINE].sort() }, null, 2)}\n`;
}

describe("the shell's compiled request table", () => {
  it("is the table levels.ts has, row by row, with what stays on the machine", () => {
    const want = gateTable();
    if (process.env.UPDATE_GATE_TABLE === "1") writeFileSync(FILE, want);
    expect(readFileSync(FILE, "utf8")).toBe(want);
  });

  it("holds every request and every name that stays, so the shell refuses nothing the page serves and serves nothing that stays", () => {
    const file = JSON.parse(readFileSync(FILE, "utf8")) as { requests: Record<string, unknown>; stays: string[] };
    expect(Object.keys(file.requests).length).toBe(REQUEST_TABLE.size);
    expect(new Set(file.stays)).toEqual(new Set(STAYS_ON_MACHINE));
    for (const name of file.stays) expect(file.requests[name]).toBeUndefined();
  });
});
