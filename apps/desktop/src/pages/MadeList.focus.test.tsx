// @vitest-environment jsdom
// Where the keyboard goes in the list of what the team made when a rename form or a removal ask has no row to sit in (CodeRabbit on
// #943): an ask closed by Keep leaves focus on the section and not on the page body, and a name refused before any request gives the
// field its focus back, so typing after the error edits it.
import { act, startTransition, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { MadeItem } from "../runtime/made";
import { MadeView, type ChangeProps, type MadeViewProps } from "./MadeList";
import type { ChangeState } from "./madeChanges";
import type { MadeState } from "./made";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 9, 5);
const POST: MadeItem = { id: "p1", kind: "post", title: "Spring teaser", who: "pim", at: NOW / 1000 - 60, status: "draft", body: { format: "text", text: "Spring is here." }, chat: { bot: "pim", job: "j1" } };
const READY: MadeState = { kind: "ready", shop: "ws-a", items: [POST], next: null, missing: [], older: false, more: "idle", capped: false };
let ready: MadeState = { ...READY };
const noop = () => {};

let host: HTMLDivElement;
let root: Root;
const draw = (state: ChangeState, onSave: () => void = noop) => {
  const changes: ChangeProps = { state, note: null, onRename: noop, onType: noop, onSave, onCancel: noop, onDownload: noop, onDelete: noop, onConfirm: noop };
  const props: MadeViewProps = { state: ready, chip: "all", open: null, nowMs: NOW, copied: false, note: null, canShare: true, nameOf: (b) => b,
    onChip: noop, onOpen: noop, onRetry: noop, onMore: noop, onChat: noop, onCopy: noop, onShare: noop, onAsk: noop, changes };
  return act(async () => root.render(<MadeView {...props} />));
};
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  setLang("en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("focus in the list when a change has no row", () => {
  it("leaves focus on the section, not the page body, when the orphan ask is closed with Keep", async () => {
    await draw({ kind: "deleting", shop: "ws-a", id: "gone", name: "Price list", live: false, busy: false, error: "We could not confirm it was deleted." });
    byId("made-ask-no")!.focus();
    expect(document.activeElement).toBe(byId("made-ask-no"));
    await draw({ kind: "idle" });
    expect(byId("made-orphan")).toBeNull();
    expect(document.activeElement).toBe(byId("made"));
  });

  it("leaves focus on the section when a changed stamp restarts the list and its rows and canvas go (CodeRabbit on #915)", async () => {
    const change: ChangeState = { kind: "idle" };
    await draw(change);
    const row = host.querySelector<HTMLElement>("button");
    row!.focus();
    expect(document.activeElement).toBe(row);
    ready = { kind: "reading" };
    await draw(change);
    expect(byId("made")!.getAttribute("data-state")).toBe("reading");
    expect(document.activeElement).toBe(byId("made"));
    ready = { ...READY };
  });

  it("gives the field its focus back when a name is refused before any request, so typing edits it", async () => {
    const orphan = { kind: "renaming" as const, shop: "ws-a", id: "gone", was: "Price list", draft: "", busy: false };
    await draw({ ...orphan, error: null });
    // Enter moves focus to the form before Save, as the form does on submit.
    byId("made-rename")!.focus();
    expect(document.activeElement).toBe(byId("made-rename"));
    await draw({ ...orphan, error: "Give it a name." });
    expect(document.activeElement).toBe(byId("made-rename-name"));
  });

  it("gives the field its focus back after the same refusal a second time (CodeRabbit on #962)", async () => {
    const refused = { kind: "renaming" as const, shop: "ws-a", id: "gone", was: "Price list", draft: "", busy: false, error: "Give it a name." };
    // a save that is refused again leaves the same state: neither the error nor busy changes
    await draw(refused, noop);
    expect(document.activeElement).toBe(byId("made-rename-name"));
    await act(async () => {
      byId("made-rename")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(byId("made-rename-name"));
  });
});

describe("the live region and a render React throws away (CodeRabbit on #983)", () => {
  it("compares against the last committed events, not a discarded render's", async () => {
    const failed: MadeState = { ...READY, more: "failed", next: "x" };
    const changes: ChangeProps | undefined = undefined;
    let block = false;
    const never = new Promise<void>(() => {});
    const Gate = () => {
      if (block) throw never;
      return null;
    };
    const view = (state: MadeState, copied: boolean, note: string | null) => (
      <>
        <MadeView state={state} chip="all" open={null} nowMs={NOW} copied={copied} note={note} canShare nameOf={(b) => b}
          onChip={noop} onOpen={noop} onRetry={noop} onMore={noop} onChat={noop} onCopy={noop} onShare={noop} onAsk={noop} changes={changes} />
        <Suspense fallback={null}><Gate /></Suspense>
      </>
    );
    const live = () => byId("made-live")!.textContent;
    await act(async () => root.render(view(READY, false, "Couldn't copy.")));
    expect(live()).toBe("Couldn't copy.");
    // the next page fails: the latest event is now the list's
    await act(async () => root.render(view(failed, false, "Couldn't copy.")));
    expect(live()).toContain("couldn't be loaded");
    // A transition renders the Copy's outcome and throws it away because the Gate suspends.
    block = true;
    await act(async () => {
      startTransition(() => root.render(view(failed, true, "Couldn't copy.")));
    });
    block = false;
    // The committed render has no Copy: the list's failure stays what is said, as it was before the discarded render.
    await act(async () => root.render(view(failed, false, "Couldn't copy.")));
    expect(live()).toContain("couldn't be loaded");
  });
});
