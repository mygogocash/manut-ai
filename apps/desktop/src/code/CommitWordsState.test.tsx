// @vitest-environment jsdom
// The commit message's box, used (item 262c, CodeRabbit and Qodo on #414): a proposal an edit has overtaken is not "Copied", the
// two copy notes never contradict, an edited proposal is still there on the way back and is never another folder's, and a run is
// cancelled with the box that asked for it. The box's words and masked material are CommitWords.test.tsx's.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { setTitleModel } from "../lib/titleModel";
import type { TitleRequest } from "../sessions/host";
import { CommitWords, forgetCommitDrafts, type CommitHost } from "./CommitWords";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const file = { path: "src/a.ts", kind: "update" as const, added: 1, removed: 0, lines: ["+x"] };

describe("the commit message's box, used", () => {
  let box: HTMLDivElement;
  let root: Root;
  const q = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = (id: string) => act(async () => { q(id)!.click(); });
  const type = (v: string) =>
    act(async () => {
      const el = q("commit-words-text") as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const draw = (host: CommitHost, worktree = "/w/a") =>
    act(async () => {
      root.render(<CommitWords key={worktree} host={host} worktree={worktree} files={[file]} />);
    });
  const hostOf = (title = "Add it") => ({
    seen: [] as TitleRequest[],
    titleRun: async function (this: { seen: TitleRequest[] }, r: TitleRequest) {
      this.seen.push(r);
      return { title, body: "" };
    },
    titleCancel: async () => undefined,
  });
  const clip = (writeText: (s: string) => Promise<void>) => vi.stubGlobal("navigator", { clipboard: { writeText } });

  beforeEach(() => {
    setLang("en");
    const m = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
    setTitleModel({ on: true, model: "haiku" });
    forgetCommitDrafts();
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });

  it("does not say Copied for words an edit has overtaken while the clipboard was answering", async () => {
    let done!: () => void;
    clip(() => new Promise<void>((r) => (done = r)));
    await draw(hostOf());
    await click("commit-words-suggest");
    await click("commit-words-copy");
    await type("Add it, and more");
    await act(async () => done());
    expect(q("commit-words-copy")!.textContent).toBe(t("titles.commit.copy"));
  });

  it("says Copied when nothing changed meanwhile", async () => {
    clip(async () => undefined);
    await draw(hostOf());
    await click("commit-words-suggest");
    await click("commit-words-copy");
    expect(q("commit-words-copy")!.textContent).toBe(t("titles.commit.copied"));
  });

  it("never shows Copied and Could not copy together, and a new proposal drops an old failure", async () => {
    let refuse = false;
    clip(async () => (refuse ? Promise.reject(new Error("no")) : undefined));
    await draw(hostOf());
    await click("commit-words-suggest");
    await click("commit-words-copy");
    expect(q("commit-words-copy")!.textContent).toBe(t("titles.commit.copied"));
    refuse = true;
    await click("commit-words-copy");
    expect(q("commit-words-copy-failed")).not.toBeNull();
    expect(q("commit-words-copy")!.textContent).toBe(t("titles.commit.copy"));
    await click("commit-words-suggest");
    expect(q("commit-words-copy-failed")).toBeNull();
  });

  it("keeps an edited proposal on the way back, for its own folder only", async () => {
    const host = hostOf();
    await draw(host, "/w/a");
    await click("commit-words-suggest");
    await type("My own words");
    await act(async () => root.render(null));
    await draw(host, "/w/a");
    expect((q("commit-words-text") as HTMLTextAreaElement).value).toBe("My own words");
    await draw(host, "/w/b");
    expect(q("commit-words-text")).toBeNull();
  });

  it("cancels its own run by the folder's commit key when it goes away, and does not when nothing runs", async () => {
    const cancelled: string[] = [];
    let release!: () => void;
    const host: CommitHost = {
      titleRun: () => new Promise((_, no) => (release = () => no(new Error("cancelled")))),
      titleCancel: async (k) => void cancelled.push(k),
    };
    await draw(host, "/w/a");
    await click("commit-words-suggest");
    await act(async () => root.render(null));
    expect(cancelled).toEqual(["/w/a#commit"]);
    await act(async () => release());
    cancelled.length = 0;
    await draw({ ...hostOf(), titleCancel: async (k) => void cancelled.push(k) }, "/w/a");
    await act(async () => root.render(null));
    expect(cancelled).toEqual([]);
  });
});

describe("Settings' list of what a model reads", () => {
  it("names the files not committed yet in the developer's own folder, in every language", async () => {
    const { DICT } = await import("../i18n");
    expect(DICT.en["titles.reads.hint"]).toContain("your own folder");
    for (const l of ["ja", "ko", "zh"] as const) expect(DICT[l]["titles.reads.hint"]).not.toBe(DICT.en["titles.reads.hint"]);
  });

  it("says key protection is by pattern and can miss a key kept under an unknown name, in every language", async () => {
    const { DICT } = await import("../i18n");
    expect(DICT.en["titles.reads.hint"]).toContain("by pattern");
    expect(DICT.en["titles.reads.hint"]).toContain("can still be sent");
    expect(DICT.ja["titles.reads.hint"]).toContain("パターン");
    expect(DICT.ko["titles.reads.hint"]).toContain("패턴");
    expect(DICT.zh["titles.reads.hint"]).toContain("模式");
  });
});
