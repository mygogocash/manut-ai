import { describe, expect, it } from "vitest";
import { returnPathOf, signInThenReturn } from "../src/router";

describe("where a sign-in sends the person back to (item 331c)", () => {
  it("keeps a receipt and a chat link's hand-off, and reads back what signInThenReturn wrote", () => {
    expect(returnPathOf("?next=%2Freceipt%2Fdemo-receipt")).toBe("/receipt/demo-receipt");
    expect(returnPathOf("?next=/open/chat/pilot:northlight/cht-0a1b2c3d4-xyz-0a1b2c3d")).toBe("/open/chat/pilot:northlight/cht-0a1b2c3d4-xyz-0a1b2c3d");
    const written = signInThenReturn("/app/", "/receipt/a b");
    expect(returnPathOf(written.slice(written.indexOf("?")))).toBeNull(); // a space is not a path character here
    const ok = signInThenReturn("/app/", "/receipt/abc");
    expect(returnPathOf(ok.slice(ok.indexOf("?")))).toBe("/receipt/abc");
  });

  it("keeps a receipt token holding the characters encodeURIComponent leaves as they are", () => {
    for (const token of ["a!", "it's", "(x)", "a*b"]) {
      const written = signInThenReturn("/app/", `/receipt/${encodeURIComponent(token)}`);
      expect(returnPathOf(written.slice(written.indexOf("?"))), token).toBe(`/receipt/${encodeURIComponent(token)}`);
    }
  });

  it("refuses everything that is not one of those pages: other sites, tricks, other pages, repeats, too long", () => {
    const bad = [
      "", "?next=", "?next=https://evil.example/receipt/x", "?next=//evil.example/receipt/x", "?next=%5C%5Cevil.example",
      "?next=/receipt/x&next=/receipt/y", "?next=/ops", "?next=/approve/tok", "?next=/app/", "?next=/open/chat/only-one", "?next=/open/chat/pilot:northlight/thr_1",
      "?next=javascript:alert(1)", `?next=/receipt/${"a".repeat(600)}`, "?next=/receipt/x?y=1", "?next=/receipt/x%00",
    ];
    for (const search of bad) expect(returnPathOf(search), search).toBeNull();
  });
});
