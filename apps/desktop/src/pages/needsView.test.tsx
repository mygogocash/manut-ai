// @vitest-environment jsdom
// Needs you's states, as a person meets them (item 362; docs/design/redesign/flows/approvals.md, "Needs you"): the skeleton while the
// read is on its way, "Couldn't load what's waiting" with Try again (above the cards already held, never instead of them), the grouping
// past twenty, a card whose chat is gone, "You answered N today", and J and K. The view is drawn from props, so each state is set up as
// the page would give it; the page's own wiring to the store is in NeedsPage.live.test.tsx.
import { act, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { NeedsView, type NeedRow, type NeedsViewProps } from "./NeedsPage";
import { useNeedsKeys } from "./needsHooks";
import { NEEDS_GROUP_OVER, groupByMember } from "./needsStates";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (key: string, who = "Nam", over: Partial<NeedRow> = {}): NeedRow => ({ key, who, kind: "approval", text: `Allow ${key}?`, age: "3m", face: null, open: vi.fn(), at: 0, ...over });
const many = (n: number, who: string, from = 0): NeedRow[] => Array.from({ length: n }, (_, i) => row(`${who}-${from + i}`, who));

let host: HTMLDivElement;
let root: Root;
const draw = (ui: ReactNode) => act(async () => root.render(ui));
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
/** What a kit button with a busy label shows and says: it holds both its faces in one cell, and only the one not hidden from a screen reader is on show. */
const shown = (button: Element | null) => text(button?.querySelector(".k-face:not([aria-hidden])") ?? null);

beforeEach(() => {
  setLang("en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("while the read is on its way", () => {
  it("shows nothing for the first 0.2s, then two skeleton cards in the card's shape, and never 'Nothing needs you'", async () => {
    vi.useFakeTimers();
    await draw(<NeedsView rows={[]} read="loading" />);
    expect(q("needs-loading")).not.toBeNull();
    expect(q("needs-empty")).toBeNull();
    act(() => void vi.advanceTimersByTime(199));
    expect(host.querySelectorAll(".k-skel")).toHaveLength(0);
    act(() => void vi.advanceTimersByTime(1));
    const cards = [...host.querySelectorAll<HTMLElement>(".need-skel")];
    expect(cards).toHaveLength(2);
    // three lines each, at the flow's widths
    expect(cards.map((c) => [...c.querySelectorAll<HTMLElement>(".k-skel")].map((s) => s.style.width))).toEqual([
      ["40%", "90%", "30%"],
      ["35%", "75%", "30%"],
    ]);
    expect(q("needs-empty")).toBeNull();
    expect(text(q("needs-live"))).toBe("");
  });

  it("tells a screen reader what is loading once a second has gone, and says so when it is slow after ten", async () => {
    vi.useFakeTimers();
    await draw(<NeedsView rows={[]} read="loading" />);
    const region = q("needs-loading")!.querySelector('[role="status"]')!;
    act(() => void vi.advanceTimersByTime(999));
    expect(text(region)).toBe("");
    act(() => void vi.advanceTimersByTime(1));
    expect(text(region)).toBe("Loading what's waiting.");
    act(() => void vi.advanceTimersByTime(8_999));
    expect(text(region)).toBe("Loading what's waiting.");
    act(() => void vi.advanceTimersByTime(1));
    expect(text(region)).toBe("Loading what's waiting.Still loading. You can leave this page.");
  });

  it("shows the cards it already has instead of a skeleton: what has arrived is not hidden behind what has not", async () => {
    vi.useFakeTimers();
    await draw(<NeedsView rows={[row("a"), row("b")]} read="loading" />);
    act(() => void vi.advanceTimersByTime(30_000));
    expect(all("needs-row")).toHaveLength(2);
    expect(q("needs-loading")).toBeNull();
    expect(q("needs-empty")).toBeNull();
  });

  it("is the empty state only once the read is over: ready and empty says 'Nothing needs you'", async () => {
    await draw(<NeedsView rows={[]} read="ready" />);
    expect(text(q("needs-empty"))).toContain("Nothing needs you");
    expect(q("needs-loading")).toBeNull();
    expect(q("needs-load-error")).toBeNull();
  });
});

describe("when the read failed", () => {
  it("says so, with Try again, and is not the empty state: a failed read and an empty list are two different things", async () => {
    const onRetry = vi.fn();
    await draw(<NeedsView rows={[]} read="failed" onRetry={onRetry} />);
    const banner = q("needs-load-error")!;
    expect(text(banner.querySelector(".k-banner-text"))).toBe("Couldn't load what's waiting.");
    expect(banner.getAttribute("data-tone")).toBe("bad");
    expect(q("needs-empty")).toBeNull();
    expect(q("needs-loading")).toBeNull();
    // spoken once, in the banner's own polite region, and nothing is said of an empty list
    expect(text(banner.querySelector('[role="status"]'))).toBe("Couldn't load what's waiting.");
    expect(text(q("needs-live"))).toBe("");
    const retry = q("needs-retry")!;
    expect(shown(retry)).toBe("Try again");
    expect(retry.hasAttribute("aria-busy")).toBe(false);
    act(() => retry.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps the cards already on screen under the banner: a failed refresh never takes away what was read", async () => {
    await draw(<NeedsView rows={[row("a"), row("b")]} read="failed" onRetry={vi.fn()} />);
    expect(q("needs-load-error")).not.toBeNull();
    expect(all("needs-row")).toHaveLength(2);
    expect(q("needs-empty")).toBeNull();
    // the banner comes first in the column, then the cards
    const col = q("needs-col")!;
    const order = [...col.querySelectorAll('[data-testid="needs-load-error"], [data-testid="needs-row"]')].map((e) => e.getAttribute("data-testid"));
    expect(order).toEqual(["needs-load-error", "needs-row", "needs-row"]);
  });

  it("shows the read as on its way while Try again works, and a press then does nothing more", async () => {
    const onRetry = vi.fn();
    await draw(<NeedsView rows={[]} read="failed" onRetry={onRetry} retrying />);
    const retry = q("needs-retry")!;
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(shown(retry)).toBe("Trying again…");
    act(() => retry.click());
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("offers no button when the page gave it nothing to call", async () => {
    await draw(<NeedsView rows={[]} read="failed" />);
    expect(q("needs-load-error")).not.toBeNull();
    expect(q("needs-retry")).toBeNull();
  });

  it("goes when the read works: the banner leaves and the empty state or the cards take its place", async () => {
    await draw(<NeedsView rows={[]} read="failed" onRetry={vi.fn()} />);
    await draw(<NeedsView rows={[]} read="ready" onRetry={vi.fn()} />);
    expect(q("needs-load-error")).toBeNull();
    expect(q("needs-empty")).not.toBeNull();
  });
});

describe("when nothing waits", () => {
  it("says how many wait, and 'Nothing needs you' when none does, from one region that was there before its words", async () => {
    await draw(<NeedsView rows={[]} read="loading" />);
    const live = q("needs-live")!;
    expect(live.getAttribute("role")).toBe("status");
    expect(text(live)).toBe("");
    // the same element each time, with other words: a region that arrives with its words is not always read
    const said = async (rows: NeedRow[]) => {
      await draw(<NeedsView rows={rows} read="ready" />);
      expect(q("needs-live")).toBe(live);
      return [text(live), live.className];
    };
    expect(await said([row("a"), row("b")])).toEqual(["2 waiting, oldest first", "needs-count"]);
    expect(await said([row("a")])).toEqual(["1 waiting", "needs-count"]);
    // shown to everyone while asks wait; the empty state below says the same in larger words, so then it is only heard
    expect(await said([])).toEqual(["Nothing needs you", "vh"]);
  });

  it("does not count an ask that is over, which may be all that is left on the page", async () => {
    const over = row("z", "Nam", { ended: true });
    await draw(<NeedsView rows={[over, row("a")]} read="ready" />);
    expect(text(q("needs-live"))).toBe("1 waiting");
    expect(host.querySelector("ul.needs")!.getAttribute("aria-label")).toBe("Waiting for your answer");
    await draw(<NeedsView rows={[over]} read="ready" />);
    expect(text(q("needs-live"))).toBe("Nothing needs you");
    expect(q("needs-empty")).not.toBeNull();
    expect(host.querySelector("ul.needs")!.hasAttribute("aria-label")).toBe(false);
  });

  it("says how many the person answered today, as its own line under the empty state's words", async () => {
    await draw(<NeedsView rows={[]} read="ready" answered={5} />);
    const note = q("needs-answered")!;
    expect(text(note)).toBe("You answered 5 today.");
    expect(note.parentElement).toBe(q("needs-empty"));
    await draw(<NeedsView rows={[]} read="ready" answered={1} />);
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
  });

  it("says it under the cards while asks still wait", async () => {
    await draw(<NeedsView rows={[row("a")]} read="ready" answered={5} />);
    expect(text(q("needs-answered"))).toBe("You answered 5 today.");
    expect(q("needs-answered")).toBe(q("needs-col")!.lastElementChild);
    expect(q("needs-empty")).toBeNull();
  });

  it("says nothing of answers when there were none today, or when the read has not ended well", async () => {
    await draw(<NeedsView rows={[]} read="ready" answered={0} />);
    expect(q("needs-answered")).toBeNull();
    expect(q("needs-empty")).not.toBeNull();
    await draw(<NeedsView rows={[row("a")]} read="ready" answered={0} />);
    expect(q("needs-answered")).toBeNull();
    await draw(<NeedsView rows={[row("a")]} read="failed" answered={5} />);
    expect(q("needs-answered")).toBeNull();
    await draw(<NeedsView rows={[]} read="failed" answered={5} />);
    expect(q("needs-answered")).toBeNull();
    await draw(<NeedsView rows={[]} read="loading" answered={5} />);
    expect(q("needs-answered")).toBeNull();
  });
});

describe("many waiting: grouped by member past twenty", () => {
  it("lists twenty cards whole and groups twenty-one", async () => {
    expect(NEEDS_GROUP_OVER).toBe(20);
    await draw(<NeedsView rows={[...many(12, "Mali"), ...many(8, "Nam")]} />);
    expect(all("needs-row")).toHaveLength(20);
    expect(all("needs-group")).toHaveLength(0);
    await draw(<NeedsView rows={[...many(12, "Mali"), ...many(9, "Nam")]} />);
    expect(all("needs-group")).toHaveLength(2);
    expect(all("needs-row")).toHaveLength(0);
  });

  it("goes by the order the page holds where it is given one, whatever waits now, and by none for one flat list", async () => {
    const rows = [...many(2, "Nam"), ...many(3, "Mali")];
    const [mali, nam] = groupByMember(rows);
    await draw(<NeedsView rows={rows} groups={[nam.key, mali.key]} />);
    expect(all("needs-group").map((h) => text(h))).toEqual(["Nam2 waiting", "Mali3 waiting"]);
    // grouped, each group says its own oldest first, so the line over them says only how many
    expect(text(q("needs-live"))).toBe("5 waiting");
    await draw(<NeedsView rows={[...many(12, "Mali"), ...many(9, "Nam")]} groups={null} />);
    expect(all("needs-group")).toHaveLength(0);
    expect(all("needs-row")).toHaveLength(21);
    expect(text(q("needs-live"))).toBe("21 waiting, oldest first");
  });

  it("counts in a group only what still waits", async () => {
    const rows = [row("over", "Nam", { ended: true }), ...many(2, "Nam")];
    const [nam] = groupByMember(rows);
    await draw(<NeedsView rows={rows} groups={[nam.key]} open={new Set([nam.key])} />);
    expect(q("needs-group")!.getAttribute("aria-label")).toBe("Nam, 2 waiting");
    expect(text(q("needs-group"))).toBe("Nam2 waiting");
    expect(all("needs-row")).toHaveLength(3);
  });

  it("names each member and how many wait, the one with most first, and names the count in the button's name", async () => {
    await draw(<NeedsView rows={[...many(9, "Nam"), ...many(12, "Mali")]} />);
    const heads = all("needs-group");
    expect(heads.map((h) => text(h))).toEqual(["Mali12 waiting", "Nam9 waiting"]);
    expect(heads.map((h) => h.getAttribute("aria-label"))).toEqual(["Mali, 12 waiting", "Nam, 9 waiting"]);
    expect(heads.every((h) => h.tagName === "BUTTON" && h.getAttribute("type") === "button")).toBe(true);
  });

  it("opens and closes a member's cards with the button, saying which with aria-expanded, and shows only the cards of the open groups", async () => {
    const rows = [...many(12, "Mali"), ...many(9, "Nam")];
    const [mali, nam] = groupByMember(rows);
    const onToggle = vi.fn();
    await draw(<NeedsView rows={rows} open={new Set()} onToggle={onToggle} />);
    const first = all("needs-group")[0];
    expect(first.getAttribute("aria-expanded")).toBe("false");
    expect(first.hasAttribute("aria-controls")).toBe(false);
    act(() => first.click());
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(mali.key);
    await draw(<NeedsView rows={rows} open={new Set([mali.key])} onToggle={onToggle} />);
    expect(all("needs-group")[0].getAttribute("aria-expanded")).toBe("true");
    expect(all("needs-group")[1].getAttribute("aria-expanded")).toBe("false");
    expect(all("needs-row")).toHaveLength(12);
    const controlled = host.querySelector(`#${all("needs-group")[0].getAttribute("aria-controls")}`);
    expect(controlled?.querySelectorAll('[data-testid="needs-row"]')).toHaveLength(12);
    await draw(<NeedsView rows={rows} open={new Set([mali.key, nam.key])} onToggle={onToggle} />);
    expect(all("needs-row")).toHaveLength(21);
  });

  it("keeps every card's description pointing at its own line, one id for each, across groups", async () => {
    const rows = [...many(12, "Mali"), ...many(9, "Nam")];
    const open = new Set(groupByMember(rows).map((g) => g.key));
    await draw(<NeedsView rows={rows} open={open} />);
    const described = [...host.querySelectorAll<HTMLElement>("[aria-describedby]")].map((e) => e.getAttribute("aria-describedby")!);
    expect(described).toHaveLength(42);
    for (const id of described) expect(host.querySelectorAll(`[id="${id}"]`), id).toHaveLength(1);
    const ids = [...host.querySelectorAll<HTMLElement>(".need .l1")].map((e) => e.id);
    expect(new Set(ids).size).toBe(21);
  });

  it("keeps one member of two shops as two groups, each saying whose it is", async () => {
    const rows = [...many(11, "Buddy").map((r) => ({ ...r, shop: "Ran Pa Noi" })), ...many(10, "Buddy", 11).map((r) => ({ ...r, shop: "Noi Photography" }))];
    await draw(<NeedsView rows={rows} />);
    expect(all("needs-group").map((h) => h.getAttribute("aria-label"))).toEqual(["Buddy, 11 waiting", "Buddy, 10 waiting"]);
  });
});

describe("a card whose chat is gone", () => {
  const gone = row("g", "Nightly tests", { kind: "workflow", gone: true, text: "Step 2 of 3 asks you: Shall I publish the fix?", asked: "09:14" });

  it("still shows, says it is from a deleted chat, and has nothing to open", async () => {
    await draw(<NeedsView rows={[gone]} />);
    const card = q("needs-row")!;
    expect(text(card.querySelector(".need-who"))).toBe("Nightly tests · Waiting since 09:14 · From a deleted chat");
    expect(text(card)).toContain("Shall I publish the fix?");
    expect(card.querySelector("button")).toBeNull();
    expect(q("needs-look")).toBeNull();
    expect(q("needs-open")).toBeNull();
    const stop = q("needs-gone")!;
    // not a tab stop of its own (the page's tab order is the buttons), but a place J and K can put the focus
    expect(stop.getAttribute("role")).toBe("group");
    expect(stop.getAttribute("aria-labelledby")).toBe(card.querySelector(".l1")!.id);
    expect(stop.getAttribute("tabindex")).toBe("-1");
    expect(stop.hasAttribute("data-need-stop")).toBe(true);
  });

  it("does not call a card whose chat is there a deleted one, and opens it as before", async () => {
    const open = vi.fn();
    await draw(<NeedsView rows={[row("a", "Nam", { open })]} />);
    expect(text(q("needs-row"))).not.toContain("From a deleted chat");
    act(() => q("needs-open")!.click());
    act(() => q("needs-look")!.click());
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe("J and K", () => {
  function Page(props: Omit<NeedsViewProps, "listRef">) {
    const ref = useRef<HTMLDivElement>(null);
    useNeedsKeys(ref);
    return <NeedsView {...props} listRef={ref} />;
  }
  const keyInit = (key: string): KeyboardEventInit => ({ key, code: key === "j" ? "KeyJ" : key === "k" ? "KeyK" : "", bubbles: true, cancelable: true });
  const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
    const e = new KeyboardEvent("keydown", { ...keyInit(key), ...init });
    act(() => void target.dispatchEvent(e));
    return e;
  };
  const stops = () => [...host.querySelectorAll<HTMLElement>("[data-need-stop]")];

  it("moves the focus to the first card on J from nowhere, then on to the next, and back on K, one card at a time", async () => {
    await draw(<Page rows={[row("a"), row("b"), row("c")]} />);
    expect(document.activeElement).toBe(document.body);
    const e = press(document.body, "j");
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(stops()[0]);
    press(document.activeElement!, "j");
    expect(document.activeElement).toBe(stops()[1]);
    press(document.activeElement!, "j");
    expect(document.activeElement).toBe(stops()[2]);
    press(document.activeElement!, "k");
    expect(document.activeElement).toBe(stops()[1]);
  });

  it("goes to the last card on K from nowhere", async () => {
    await draw(<Page rows={[row("a"), row("b"), row("c")]} />);
    press(document.body, "k");
    expect(document.activeElement).toBe(stops()[2]);
  });

  it("stops at the ends, and takes no key it does not use there", async () => {
    await draw(<Page rows={[row("a"), row("b")]} />);
    stops()[0].focus();
    expect(press(stops()[0], "k").defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(stops()[0]);
    stops()[1].focus();
    expect(press(stops()[1], "j").defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(stops()[1]);
  });

  it("counts a card as the one it is on while the focus is on its other button, Look first", async () => {
    await draw(<Page rows={[row("a"), row("b"), row("c")]} />);
    const look = all("needs-look")[1];
    look.focus();
    press(look, "j");
    expect(document.activeElement).toBe(stops()[2]);
    all("needs-look")[1].focus();
    press(document.activeElement!, "k");
    expect(document.activeElement).toBe(stops()[0]);
  });

  it("reaches a card whose chat is gone, as it reaches the others", async () => {
    await draw(<Page rows={[row("a"), row("g", "Nightly", { kind: "workflow", gone: true }), row("c")]} />);
    stops()[0].focus();
    press(stops()[0], "j");
    expect(document.activeElement).toBe(q("needs-gone"));
    press(document.activeElement!, "j");
    expect(document.activeElement).toBe(stops()[2]);
  });

  it("goes by the member's heading when the asks are grouped, and through an open group's cards in their order", async () => {
    const rows = [...many(12, "Mali"), ...many(9, "Nam")];
    const [mali] = groupByMember(rows);
    await draw(<Page rows={rows} open={new Set([mali.key])} />);
    expect(stops()).toHaveLength(2 + 12);
    expect(stops()[0].getAttribute("data-testid")).toBe("needs-group");
    expect(stops()[1].getAttribute("data-testid")).toBe("needs-open");
    expect(stops()[13].getAttribute("data-testid")).toBe("needs-group");
    press(document.body, "j");
    expect(document.activeElement).toBe(stops()[0]);
    press(document.activeElement!, "j");
    expect(document.activeElement).toBe(stops()[1]);
  });

  it("is not taken in a field, a text area, anything editable, a dialog or a menu: the letter stays what the person typed", async () => {
    await draw(
      <>
        <Page rows={[row("a"), row("b")]} />
        <input data-testid="field" />
        <textarea data-testid="area" />
        <div data-testid="editable" contentEditable suppressContentEditableWarning>
          x
        </div>
        <div role="dialog">
          <button data-testid="in-dialog">ok</button>
        </div>
        <div role="menu">
          <button data-testid="in-menu">item</button>
        </div>
      </>,
    );
    for (const id of ["field", "area", "editable", "in-dialog", "in-menu"]) {
      const target = q(id)!;
      target.focus();
      const e = press(target, "j");
      expect(e.defaultPrevented, id).toBe(false);
      expect(document.activeElement, id).toBe(target);
    }
  });

  it("is not taken with ⌘, Ctrl, Alt or Shift held, nor while an input method is composing", async () => {
    await draw(<Page rows={[row("a"), row("b")]} />);
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }] satisfies KeyboardEventInit[]) {
      const e = press(document.body, "j", init);
      expect(e.defaultPrevented, JSON.stringify(init)).toBe(false);
      expect(document.activeElement, JSON.stringify(init)).toBe(document.body);
    }
  });

  it("is not taken when something else has already taken the key", async () => {
    await draw(<Page rows={[row("a"), row("b")]} />);
    const first = new KeyboardEvent("keydown", { ...keyInit("j"), cancelable: true });
    first.preventDefault();
    act(() => void document.body.dispatchEvent(first));
    expect(document.activeElement).toBe(document.body);
  });

  it("takes no key when nothing is there to move to, and none when the page is not in front", async () => {
    await draw(<Page rows={[]} read="ready" />);
    expect(press(document.body, "j").defaultPrevented).toBe(false);
    await draw(<Page rows={[row("a"), row("b")]} />);
    host.setAttribute("aria-hidden", "true");
    expect(press(document.body, "j").defaultPrevented).toBe(false);
    host.removeAttribute("aria-hidden");
    host.setAttribute("inert", "");
    expect(press(document.body, "j").defaultPrevented).toBe(false);
    host.removeAttribute("inert");
    expect(press(document.body, "j").defaultPrevented).toBe(true);
  });

  it("goes by where J and K are on a keyboard that prints no Latin letter (Thai)", async () => {
    await draw(<Page rows={[row("a"), row("b")]} />);
    press(document.body, "า", { code: "KeyJ" });
    expect(document.activeElement).toBe(stops()[0]);
    press(document.activeElement!, "า", { code: "KeyJ" });
    expect(document.activeElement).toBe(stops()[1]);
    press(document.activeElement!, "ำ", { code: "KeyK" });
    expect(document.activeElement).toBe(stops()[0]);
  });

  it("is let go with the page: a key after it has closed moves nothing and is not taken", async () => {
    await draw(<Page rows={[row("a"), row("b")]} />);
    await draw(null);
    expect(press(document.body, "j").defaultPrevented).toBe(false);
  });
});
