// @vitest-environment jsdom
// Settings › General, used in a browser document (item 326): the small preferences kept on this computer (notifications, Hide details,
// quiet hours, disk space, sounds, what the window's close does, keeping the computer awake) each save at once and say "Saved" by their
// own row, and one this computer would not keep is "Couldn't save" with the old value still chosen, where the row said "Saved" for a
// change that was gone at the next start. Each is written by a function that drops what the storage refuses and is read straight back
// from the storage, so each choice is read back before the row says anything (window/kept.ts, CodeRabbit on #478). That each row has a
// place for "Saved" at all is RowsThatSave.test.tsx's; the Sounds rows below this group are SoundsSaves.test.tsx's.
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { DEFAULT_QUIET } from "../lib/outside";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WHY = "Couldn’t save. This computer would not keep it. Try again.";

describe("Settings › General, used", () => {
  // Settings loads every one of its pages' modules, which takes a few seconds on a cold run.
  let Settings: (p: { page: string; onClose: () => void }) => ReactElement;
  let host: HTMLDivElement;
  let root: Root;
  const q = <E extends HTMLElement>(testId: string) => host.querySelector<E>(`[data-testid="${testId}"]`)!;
  const rowOf = (testId: string) => q(testId).closest<HTMLElement>(".st-row")!;
  const markOf = (testId: string) => rowOf(testId).querySelector<HTMLElement>('[data-testid="row-save"]')!;
  const whyOf = (testId: string) => rowOf(testId).querySelector<HTMLElement>('[data-testid="row-why"]');
  /** Every row of the page that says "Saved" just now. */
  const saidSaved = () => [...host.querySelectorAll<HTMLElement>('[data-testid="row-save"]')].filter((m) => m.textContent === "Saved");
  const radios = (testId: string) => [...q(testId).querySelectorAll<HTMLElement>('[role="radio"]')];
  const chosen = (testId: string) => radios(testId).find((r) => r.getAttribute("aria-checked") === "true")?.textContent;
  const onOff = (testId: string) => (q(testId).getAttribute("aria-checked") === "true" ? "on" : "off");
  const press = (testId: string) =>
    act(async () => {
      q(testId).click();
    });
  const choose = (testId: string, label: string) =>
    act(async () => {
      radios(testId)
        .find((r) => r.textContent === label)!
        .click();
    });
  /** Type into a time field the way a person does: the value is set through the browser's own setter and the field says it changed. */
  const type = (testId: string, value: string) =>
    act(async () => {
      const el = q<HTMLInputElement>(testId);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  /** Make the storage refuse every write, as a full or private one does, for the length of `attempt`. */
  const refusing = async (attempt: () => Promise<void>) => {
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage is full");
    });
    try {
      await attempt();
      expect(refuse).toHaveBeenCalled();
    } finally {
      refuse.mockRestore();
    }
  };

  /** Make the storage refuse every read and every write, as one does that the person has since shut off or that was cleared under the page. */
  const unreadable = async (attempt: () => Promise<void>) => {
    const refuse = (): never => {
      throw new Error("storage is shut");
    };
    const reads = vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    try {
      await attempt();
      expect(reads).toHaveBeenCalled();
    } finally {
      reads.mockRestore();
      writes.mockRestore();
    }
  };

  beforeAll(async () => {
    setLang("en");
    const { getStore } = await import("../state/store");
    Settings = (await import("./Settings.slot")).default as typeof Settings;
    await getStore().actions.init();
  }, 30_000);
  beforeEach(async () => {
    setLang("en");
    localStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<Settings page="general" onClose={() => {}} />);
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  /** Each preference: its control, where it is kept, what the control shows before and after the change, and what the storage holds then. */
  interface Pref {
    id: string;
    key: string;
    change: () => Promise<void>;
    /** The way back to what the control showed before. */
    revert: () => Promise<void>;
    shown: () => string | null | undefined;
    before: string;
    after: string;
    stored: string;
  }
  const PREFS: [name: string, pref: () => Pref][] = [
    ["Notify me", () => ({ id: "notify-seg", key: "manut.notify", change: () => press("notify-seg"), revert: () => press("notify-seg"), shown: () => onOff("notify-seg"), before: "on", after: "off", stored: "off" })],
    [
      "Also notify on errors",
      () => ({ id: "notify-errors-seg", key: "manut.notifyErrors", change: () => press("notify-errors-seg"), revert: () => press("notify-errors-seg"), shown: () => onOff("notify-errors-seg"), before: "off", after: "on", stored: "on" }),
    ],
    ["Hide details", () => ({ id: "set-hide-details", key: "manut.notify.hide", change: () => press("set-hide-details"), revert: () => press("set-hide-details"), shown: () => onOff("set-hide-details"), before: "off", after: "on", stored: "on" })],
    [
      "Quiet hours",
      () => ({
        id: "set-quiet",
        key: "manut.notify.quiet",
        change: () => type("set-quiet-start", "21:15"), revert: () => type("set-quiet-start", DEFAULT_QUIET.start),
        shown: () => q<HTMLInputElement>("set-quiet-start").value,
        before: DEFAULT_QUIET.start,
        after: "21:15",
        stored: `21:15-${DEFAULT_QUIET.end}`,
      }),
    ],
    ["Low disk space", () => ({ id: "set-disk-warn", key: "manut.diskWarn", change: () => choose("set-disk-warn", "5 GB"), revert: () => choose("set-disk-warn", "20 GB"), shown: () => chosen("set-disk-warn"), before: "20 GB", after: "5 GB", stored: "5" })],
    ["Sounds", () => ({ id: "sounds-seg", key: "manut.sounds", change: () => press("sounds-seg"), revert: () => press("sounds-seg"), shown: () => onOff("sounds-seg"), before: "on", after: "off", stored: "off" })],
    [
      "When the window closes",
      () => ({ id: "window-close-seg", key: "manut.window.close", change: () => choose("window-close-seg", "Quit"), revert: () => choose("window-close-seg", "Keep running"), shown: () => chosen("window-close-seg"), before: "Keep running", after: "Quit", stored: "quit" }),
    ],
    ["Keeping the computer awake", () => ({ id: "set-awake", key: "manut.awake", change: () => press("set-awake"), revert: () => press("set-awake"), shown: () => onOff("set-awake"), before: "on", after: "off", stored: "off" })],
  ];

  describe.each(PREFS)("%s", (_name, make) => {
    it("is kept, shown as chosen, and says Saved by its own row and by no other", async () => {
      const p = make();
      expect(p.shown()).toBe(p.before);
      expect(localStorage.getItem(p.key)).toBeNull();
      await p.change();
      expect(localStorage.getItem(p.key)).toBe(p.stored);
      expect(p.shown()).toBe(p.after);
      expect(markOf(p.id).textContent).toBe("Saved");
      expect(saidSaved()).toEqual([markOf(p.id)]);
      expect(whyOf(p.id)).toBeNull();
    });

    it("says it could not save, and keeps what it showed, when the storage will not take the change", async () => {
      const p = make();
      await refusing(p.change);
      expect(localStorage.getItem(p.key)).toBeNull();
      expect(p.shown()).toBe(p.before);
      expect(markOf(p.id).dataset.phase).toBe("failed");
      expect(markOf(p.id).textContent).toBe("");
      expect(whyOf(p.id)?.textContent).toBe(WHY);
      expect(saidSaved()).toEqual([]);
    });
  });

  it.each(PREFS)(
    "%s: says it could not save, and keeps what it showed, when the storage can no longer be read and the choice is the default that every read answers",
    async (_name, make) => {
      const p = make();
      await p.change();
      expect(localStorage.getItem(p.key)).toBe(p.stored);
      await unreadable(p.revert);
      // the old choice is still what is stored, and the read-back (the default) must not stand for the new one
      expect(localStorage.getItem(p.key)).toBe(p.stored);
      expect(p.shown()).toBe(p.after);
      expect(markOf(p.id).dataset.phase).toBe("failed");
      expect(whyOf(p.id)?.textContent).toBe(WHY);
    },
  );

  it("clears the reason and says Saved when the next try is kept", async () => {
    const p = PREFS[0]![1]();
    await refusing(p.change);
    expect(whyOf(p.id)?.textContent).toBe(WHY);
    await p.change();
    expect(localStorage.getItem(p.key)).toBe(p.stored);
    expect(p.shown()).toBe(p.after);
    expect(whyOf(p.id)).toBeNull();
    expect(markOf(p.id).textContent).toBe("Saved");
  });

  it("leaves the other end of the quiet hours as it was kept when the storage refuses a change of one", async () => {
    await type("set-quiet-end", "07:30");
    expect(localStorage.getItem("manut.notify.quiet")).toBe(`${DEFAULT_QUIET.start}-07:30`);
    await refusing(() => type("set-quiet-start", "20:00"));
    // both fields show what is kept, not the half that was asked for
    expect(q<HTMLInputElement>("set-quiet-start").value).toBe(DEFAULT_QUIET.start);
    expect(q<HTMLInputElement>("set-quiet-end").value).toBe("07:30");
    expect(localStorage.getItem("manut.notify.quiet")).toBe(`${DEFAULT_QUIET.start}-07:30`);
    expect(whyOf("set-quiet")?.textContent).toBe(WHY);
  });
});
