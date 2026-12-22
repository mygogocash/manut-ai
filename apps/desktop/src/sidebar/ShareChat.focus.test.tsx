// @vitest-environment jsdom
// Where focus goes in the share dialog (ShareChat.tsx) when a step takes away the button it was on: a keyboard user who pressed
// Create link must land on the next step's own control, never on nothing (CodeRabbit on #847). The rest of the dialog is
// ShareChat.test.tsx's.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { ConversationRef } from "../threads/removeAsk";
import { ShareChatView } from "./ShareChat";
import type { ShareState } from "./shareFlow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REF: ConversationRef = { bot: "buddy", thread: "conv-1", title: "Christmas post" };
const state = (over: Partial<ShareState> = {}): ShareState => ({
  ref: REF,
  phase: "ready",
  target: { shop: "pilot:northlight", title: "Christmas post", messages: 6 },
  details: false,
  error: null,
  url: null,
  ...over,
});

describe("focus in the share dialog when a step removes the focused button", () => {
  let host: HTMLDivElement;
  let root: Root;
  const draw = (s: ShareState) =>
    act(() => {
      root.render(createElement(ShareChatView, { state: s, onDetails: () => undefined, onCreate: () => undefined, onClose: () => undefined, onCopy: () => undefined }));
    });
  const byTest = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("puts focus on Cancel when Create link is pressed and the dialog ends in its error", () => {
    draw(state());
    byTest("share-create")!.focus();
    expect(document.activeElement).toBe(byTest("share-create"));
    draw(state({ phase: "creating" }));
    expect(document.activeElement).toBe(byTest("share-create"));
    draw(state({ phase: "error", error: "We couldn't confirm whether the link was made." }));
    expect(byTest("share-create")).toBeNull();
    expect(document.activeElement).toBe(byTest("share-cancel"));
  });

  it("puts focus on Done when the link is made and Create link gives way to Copy and Done", () => {
    draw(state());
    byTest("share-create")!.focus();
    draw(state({ phase: "creating" }));
    draw(state({ phase: "made", url: "https://web.manut.test/shared/abc" }));
    expect(document.activeElement).toBe(byTest("share-done"));
  });

  it("leaves focus where the person put it when the step keeps that control", () => {
    draw(state());
    byTest("share-details")!.focus();
    draw(state({ phase: "creating" }));
    draw(state({ phase: "ready", error: "Couldn't create the link." }));
    expect(document.activeElement).toBe(byTest("share-details"));
  });
});
