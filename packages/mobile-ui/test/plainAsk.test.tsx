// An approval's plain sentence on the phone (item 309c): the Mac's card says which sentence it shows, and the phone's card,
// its settled row and its sheet say it in the phone's words, with the names the title carried under it. An ask with no
// sentence (an older Mac, or one the reader refused) reads as before, the raw title; a plan still says "Start working on
// this plan?". Approve and Not now do exactly what they did: the same call with the same ask id.
import type { ApprovalAsk, AskState, MacRemote } from "@manut/machine-client";
import { readAsk } from "@manut/machine-client";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApprovalCard, approvalWords, SettledAsk } from "../src/asks/AskCards";
import { AskSheet } from "../src/frame/AskSheet";
import { plainWords } from "../src/strings/mac";
import { phoneStrings, phoneWords } from "./words";

const m = phoneStrings().mac;
const idle: AskState = { busy: null, note: null, confirm: null };
const ask = (extra: Partial<ApprovalAsk> = {}): ApprovalAsk => ({
  kind: "approval",
  id: "a1",
  revision: 1,
  open: true,
  ts: 0,
  title: "Allow Write to change notes.txt?",
  command: "",
  offers: ["once", "deny"],
  ...extra,
});
const remote = () => {
  const allowOnce = vi.fn(async () => undefined);
  const no = vi.fn(async () => undefined);
  return { allowOnce, no, remote: { may: () => true, allowOnce, no } as unknown as MacRemote };
};

describe("the words an approval leads with on the phone", () => {
  it("says each sentence in the phone's words", () => {
    expect(approvalWords(m, ask({ plain: { says: "change", file: "notes.txt", files: [] } }))).toBe("Change the file notes.txt?");
    expect(approvalWords(m, ask({ plain: { says: "deleteN", n: 3, files: [] } }))).toBe("Delete 3 files?");
    expect(approvalWords(m, ask({ plain: { says: "tool", tool: "Write", files: [] } }))).toBe("Use the tool Write?");
    expect(approvalWords(m, ask({ plain: { says: "run", files: [] } }))).toBe("Run a command on this Mac?");
    expect(approvalWords(m, ask({ plain: { says: "readAny", files: [] } }))).toBe("Read files on this Mac?");
  });

  it("draws the raw title with no sentence, and from a sentence the reader refused", () => {
    expect(approvalWords(m, ask())).toBe("Allow Write to change notes.txt?");
    const refused = readAsk({ ...ask(), plain: { says: "change", file: "/elsewhere/secret.txt" } }) as ApprovalAsk;
    expect(approvalWords(m, refused)).toBe("Allow Write to change notes.txt?");
    expect(approvalWords(m, ask({ title: "" }))).toBe(m.approvalNeeded);
  });

  it("still says a plan's own words", () => {
    expect(approvalWords(m, ask({ plan: "1. test", plain: { says: "run", files: [] } }))).toBe(m.startPlan);
  });

  it("has every sentence in all four languages, each holding its name or count", () => {
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      const w = plainWords[lang];
      for (const key of ["run", "changeAny", "deleteAny", "readAny", "fetch"] as const) expect(w[key]).not.toBe("");
      for (const key of ["change", "delete", "read"] as const) expect(w[key]("a.txt")).toContain("a.txt");
      for (const key of ["changeN", "deleteN", "readN"] as const) expect(w[key](7)).toContain("7");
      expect(w.tool("Grep")).toContain("Grep");
      expect(JSON.stringify(Object.values(w).map((v) => (typeof v === "function" ? v("x" as never) : v)))).not.toMatch(/shop/i);
    }
  });
});

describe("the card, the settled row and the sheet", () => {
  it("leads with the sentence and shows the names the title carried, whole, one to a line", () => {
    const r = remote();
    render(<ApprovalCard m={m} ask={ask({ title: "Allow Write to change a.ts, b.ts?", plain: { says: "changeAny", files: ["a.ts, b.ts"] } })} state={idle} live waiting={false} remote={r.remote} />);
    expect(screen.getByText("Change files on this Mac?")).toBeTruthy();
    expect(screen.getByTestId("mac-plain-files").textContent).toBe("a.ts, b.ts");
  });

  it("draws the raw title and no list of names without a sentence", () => {
    const r = remote();
    render(<ApprovalCard m={m} ask={ask()} state={idle} live waiting={false} remote={r.remote} />);
    expect(screen.getByText("Allow Write to change notes.txt?")).toBeTruthy();
    expect(screen.queryByTestId("mac-plain-files")).toBeNull();
  });

  it("answers exactly as before: Approve and Not now call the same calls with the same ask", () => {
    for (const plain of [undefined, { says: "change" as const, file: "notes.txt", files: [] }]) {
      const r = remote();
      const view = render(<ApprovalCard m={m} ask={ask(plain ? { plain } : {})} state={idle} live waiting={false} remote={r.remote} />);
      fireEvent.click(screen.getByRole("button", { name: m.allowOnce }));
      fireEvent.click(screen.getByRole("button", { name: m.no }));
      expect(r.allowOnce.mock.calls).toEqual([["a1"]]);
      expect(r.no.mock.calls).toEqual([["a1"]]);
      view.unmount();
    }
  });

  it("says the sentence on a settled ask", () => {
    render(<SettledAsk m={m} ask={ask({ outcome: "allowed", plain: { says: "change", file: "notes.txt", files: [] } })} note={null} />);
    expect(screen.getByText("Change the file notes.txt?")).toBeTruthy();
  });

  it("names the sheet by the sentence and shows the names under it", () => {
    const r = remote();
    render(<AskSheet m={m} words={phoneWords.frame} ask={ask({ title: "Delete `old.ts`", plain: { says: "deleteAny", files: ["Delete `old.ts`"] } })} state={idle} remote={r.remote} live close={() => undefined} />);
    expect(screen.getByRole("heading", { name: "Delete files on this Mac?" })).toBeTruthy();
    expect(screen.getByTestId("mac-plain-files").textContent).toBe("Delete `old.ts`");
  });
});
