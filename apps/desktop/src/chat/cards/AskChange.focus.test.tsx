// @vitest-environment jsdom
// The editor an ask's end puts in place of the open one (AskChange.tsx, CodeRabbit on #915): it takes the focus when the old editor
// held it and lost it, and leaves it where the person moved it, so typing after the ask ended goes where they chose.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import type { ApprovalItem } from "../../state/store";
import { ChangeEditor } from "./AskChange";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = { id: "a1", request_id: "r1", ask_gen: 1, revision: 1 } as unknown as ApprovalItem;
let host: HTMLDivElement;
let root: Root;
let composer: HTMLTextAreaElement;
const editor = (ended: boolean) => act(async () => root.render(<ChangeEditor bot="pim" item={item} draft="hello" setDraft={() => {}} ended={ended} onClose={() => {}} />));

beforeEach(() => {
  setLang("en");
  host = document.createElement("div");
  composer = document.createElement("textarea");
  document.body.append(host, composer);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  composer.remove();
});

describe("the editor of an ask that ended", () => {
  it("leaves the focus on the composer when the person moved there before the ask expired", async () => {
    await editor(false);
    composer.focus();
    await act(async () => root.unmount());
    root = createRoot(host);
    await editor(true);
    expect(document.activeElement).toBe(composer);
  });

  it("takes the focus when it was lost with the editor it replaces", async () => {
    await editor(false);
    expect(document.activeElement).toBe(host.querySelector("textarea"));
    await act(async () => root.unmount());
    expect(document.activeElement).toBe(document.body);
    root = createRoot(host);
    await editor(true);
    expect(document.activeElement).toBe(host.querySelector("textarea"));
  });

  it("still takes the focus when Change first opens", async () => {
    await editor(false);
    expect(document.activeElement).toBe(host.querySelector("textarea"));
  });
});
