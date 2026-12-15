// @vitest-environment jsdom
// Item 361: what a page that lists Drafts (pages/HomeDrafts.tsx, `useStash`) sees across a switch of workspace: the open workspace's list, read
// again when another is shown, and the Undo for a draft let go only in the workspace that let it go.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearDrafts } from "./drafts";
import { setDraftShop } from "./draftScope";
import { letGo, reloadStash, stashDraft, STASH_MAX, useStash } from "./stash";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Home's Drafts list across a switch of workspace", () => {
  let host: HTMLDivElement;
  let root: Root;
  const seen: { list: string[]; dropped: string | null }[] = [];
  function Probe() {
    const { list, dropped } = useStash();
    seen.push({ list: list.map((e) => e.text), dropped: dropped?.text ?? null });
    return null;
  }
  beforeEach(() => {
    localStorage.clear();
    reloadStash();
    seen.length = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    letGo();
    clearDrafts();
    localStorage.clear();
    reloadStash();
  });

  it("shows the open workspace's list and the Undo of its own let-go draft, and reads again when another workspace is shown", async () => {
    await act(async () => root.render(<Probe />));
    act(() => setDraftShop("shop-a"));
    // a sixth in shop-a lets its oldest go, with an Undo
    for (let n = 1; n <= STASH_MAX + 1; n++) {
      await act(async () => {
        await stashDraft({ text: `a${n}`, from: "home" }, n);
      });
    }
    expect(seen.at(-1)).toEqual({ list: ["a6", "a5", "a4", "a3", "a2"], dropped: "a1" });
    // the other workspace has its own list, and the Undo is not offered there
    act(() => setDraftShop("shop-b"));
    expect(seen.at(-1)).toEqual({ list: [], dropped: null });
    await act(async () => {
      await stashDraft({ text: "b1", from: "home" }, 10);
    });
    expect(seen.at(-1)).toEqual({ list: ["b1"], dropped: null });
    // back in the first: its list, and its Undo, are as they were
    act(() => setDraftShop("shop-a"));
    expect(seen.at(-1)).toEqual({ list: ["a6", "a5", "a4", "a3", "a2"], dropped: "a1" });
  });
});
