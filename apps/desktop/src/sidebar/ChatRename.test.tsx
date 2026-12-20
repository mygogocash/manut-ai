// @vitest-environment jsdom
// In-place chat rename and F2 shortcut in the sidebar (item 366): menu Rename, bare F2 gating, Enter/Escape,
// validation, failure recovery (Rule 2), focus restoration, and workspace-switch race isolation (Rules 1 & 5).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { HistoryView, type HistoryRowView } from "../pages/HistoryPage";
import { MAX_CHAT_TITLE } from "../threads/title";
import { ChatList, isRenameKey, type RecentItem } from "./ChatList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2026, 11, 4, 15, 0).getTime();
const TODAY = new Date(2026, 11, 4, 10, 0).getTime() / 1000;

function setInputValue(input: HTMLInputElement, value: string): void {
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  desc?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("isRenameKey (bare F2 accessibility and input/dialog/IME guards)", () => {
  const key = (over: Partial<Parameters<typeof isRenameKey>[0]> = {}) => ({
    key: "F2",
    code: "F2",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    keyCode: 113,
    ...over,
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("matches bare F2 only, rejecting modifiers and IME composition", () => {
    expect(isRenameKey(key())).toBe(true);
    expect(isRenameKey(key({ shiftKey: true }))).toBe(false);
    expect(isRenameKey(key({ ctrlKey: true }))).toBe(false);
    expect(isRenameKey(key({ metaKey: true }))).toBe(false);
    expect(isRenameKey(key({ altKey: true }))).toBe(false);
    expect(isRenameKey(key({ isComposing: true }))).toBe(false);
    expect(isRenameKey(key({ keyCode: 229 }))).toBe(false);
    expect(isRenameKey(key({ key: "F3", code: "F3" }))).toBe(false);
  });

  it("ignores F2 when typing inside an input/textarea/contentEditable or when a dialog is open", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    // jsdom does not always mirror isContentEditable from the attribute, so define it explicitly for the guard test.
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isRenameKey(key({ target: input }))).toBe(false);
    expect(isRenameKey(key({ target: textarea }))).toBe(false);
    expect(isRenameKey(key({ target: editable }))).toBe(false);

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    const btn = document.createElement("button");
    document.body.append(btn);
    expect(isRenameKey(key({ target: btn }))).toBe(false);
  });
});

describe("ChatList in-place rename", () => {
  let host: HTMLDivElement;
  let root: Root;

  const renderList = (items: RecentItem[], opts: { offline?: boolean; workspace?: string | null } = {}) =>
    act(() => {
      root.render(
        createElement(ChatList, {
          recent: items,
          working: [],
          now: NOW,
          offline: opts.offline ?? false,
          workspace: opts.workspace ?? "ws-a",
        }),
      );
    });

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

  it("opens from the row menu, confirms with Enter, and returns focus to the chat row", async () => {
    const rename = vi.fn(async (title: string) => title);
    const item = (title = "Late parcels"): RecentItem => ({
      key: "buddy:t1",
      rowKey: "thread:buddy:t1",
      title,
      ts: TODAY,
      open: () => undefined,
      rename,
    });
    renderList([item()]);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="row-more"]')!.click();
    });
    const menuRename = host.querySelector<HTMLButtonElement>('[data-testid="row-rename"]')!;
    expect(menuRename).toBeTruthy();
    expect(menuRename.getAttribute("aria-disabled")).toBeNull();

    act(() => {
      menuRename.click();
    });
    const input = host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!;
    expect(input).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("Late parcels");

    act(() => {
      setInputValue(input, "  Holiday parcel follow-up  ");
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(rename).toHaveBeenCalledWith("Holiday parcel follow-up");
    expect(host.querySelector('[data-testid="row-rename-input"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="menu-recent"]'));
  });

  it("opens via F2 on a focused row and cancels cleanly on Escape without calling rename", () => {
    const rename = vi.fn(async (title: string) => title);
    renderList([{ key: "buddy:t1", rowKey: "thread:buddy:t1", title: "Original", ts: TODAY, open: () => undefined, rename }]);

    const rowBtn = host.querySelector<HTMLButtonElement>('[data-testid="menu-recent"]')!;
    act(() => {
      rowBtn.focus();
      rowBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", code: "F2", bubbles: true, cancelable: true }));
    });
    const input = host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!;
    expect(input).toBeTruthy();
    expect(document.activeElement).toBe(input);

    act(() => {
      setInputValue(input, "Changed draft");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(rename).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="row-rename-input"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="menu-recent"]'));
    expect(host.querySelector('[data-testid="menu-recent"]')!.textContent).toContain("Original");
  });

  it("validates non-empty and max-length titles and keeps the draft open on runtime refusal", async () => {
    let shouldFail = true;
    const rename = vi.fn(async (title: string) => {
      if (shouldFail) throw new Error("The API did not rename this chat.");
      return title;
    });
    renderList([{ key: "buddy:t1", rowKey: "thread:buddy:t1", title: "Original", ts: TODAY, open: () => undefined, rename }]);

    const rowBtn = host.querySelector<HTMLButtonElement>('[data-testid="menu-recent"]')!;
    act(() => {
      rowBtn.focus();
      rowBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", code: "F2", bubbles: true, cancelable: true }));
    });
    const input = host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!;

    // Empty submission shows alert and calls nothing.
    act(() => {
      setInputValue(input, "   ");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(rename).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="row-rename-error"]')?.textContent).toBe("Enter a name for this chat.");

    // Limit + 1 shows alert and calls nothing.
    act(() => {
      setInputValue(input, "a".repeat(MAX_CHAT_TITLE + 1));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(rename).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="row-rename-error"]')?.textContent).toContain(String(MAX_CHAT_TITLE));

    // Runtime refusal shows error, keeps draft text, clears busy flag so retry succeeds.
    act(() => {
      setInputValue(input, "Retry title");
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(rename).toHaveBeenCalledTimes(1);
    const errEl = host.querySelector('[data-testid="row-rename-error"]')!;
    expect(errEl.textContent).toBe("The API did not rename this chat.");
    expect(errEl.getAttribute("role")).toBeNull();
    expect(host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!.value).toBe("Retry title");
    expect(host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!.readOnly).toBe(false);
    expect(host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!.disabled).toBe(false);
    expect(document.activeElement).toBe(host.querySelector('[data-testid="row-rename-input"]'));

    shouldFail = false;
    await act(async () => {
      host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
    expect(rename).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-testid="row-rename-input"]')).toBeNull();
  });

  it("cancels in-flight rename when switching workspaces and disables rename when offline or on task rows", async () => {
    let finish!: (v: string) => void;
    const rename = vi.fn(() => new Promise<string>((r) => (finish = r)));
    const items: RecentItem[] = [
      { key: "buddy:t1", rowKey: "thread:buddy:t1", title: "Workspace A chat", ts: TODAY, open: () => undefined, rename },
      { key: "buddy:task1", rowKey: "thread:buddy:task1", title: "Task row", ts: TODAY, open: () => undefined, renameWhy: "Team work chats keep their task name." },
    ];
    renderList(items, { workspace: "ws-a" });

    // Start rename in ws-a, then switch to ws-b before it resolves.
    const firstBtn = host.querySelectorAll<HTMLButtonElement>('[data-testid="menu-recent"]')[0]!;
    act(() => {
      firstBtn.focus();
      firstBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", code: "F2", bubbles: true, cancelable: true }));
    });
    const input = host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!;
    act(() => {
      setInputValue(input, "In-flight title");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(rename).toHaveBeenCalledTimes(1);
    // While saving: input stays readOnly + aria-busy (never disabled) so focus is preserved.
    expect(input.readOnly).toBe(true);
    expect(input.disabled).toBe(false);
    expect(input.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(input);
    renderList([{ key: "buddy:t2", rowKey: "thread:buddy:t2", title: "Workspace B chat", ts: TODAY, open: () => undefined, rename }], { workspace: "ws-b" });
    expect(host.querySelector('[data-testid="row-rename-input"]')).toBeNull();
    await act(async () => {
      finish("In-flight title");
    });
    expect(host.querySelector('[data-testid="row-rename-input"]')).toBeNull();

    // Offline disables Rename menu item and ignores F2.
    renderList(items, { offline: true, workspace: "ws-a" });
    act(() => {
      host.querySelectorAll<HTMLButtonElement>('[data-testid="row-more"]')[0]!.click();
    });
    expect(host.querySelector('[data-testid="row-rename"]')?.getAttribute("aria-disabled")).toBe("true");
    expect(host.querySelector('[data-testid="row-rename"]')?.getAttribute("title")).toBe("Needs a connection");
    act(() => {
      host.querySelector('[data-testid="row-menu"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });

    // Task row disables Rename with its own reason.
    renderList(items, { offline: false, workspace: "ws-a" });
    act(() => {
      host.querySelectorAll<HTMLButtonElement>('[data-testid="row-more"]')[1]!.click();
    });
    expect(host.querySelector('[data-testid="row-rename"]')?.getAttribute("aria-disabled")).toBe("true");
    expect(host.querySelector('[data-testid="row-rename"]')?.getAttribute("title")).toBe("Team work chats keep their task name.");
  });
});

describe("History Archive inline rename", () => {
  let host: HTMLDivElement;
  let root: Root;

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

  it("enables Rename on archived chat rows in History and saves with Enter using readOnly + aria-busy", async () => {
    let resolveSave!: (v: string) => void;
    const rename = vi.fn(() => new Promise<string>((r) => (resolveSave = r)));
    let renamingKey: string | null = null;
    const archivedRow: HistoryRowView = {
      key: "buddy:t-arch",
      rowKey: "thread:buddy:t-arch",
      place: "archived",
      bot: "buddy",
      title: "Archived chat",
      who: "Manut",
      status: "idle",
      time: "10:00",
      open: () => undefined,
      rename,
    };
    const draw = () =>
      act(() => {
        root.render(
          createElement(HistoryView, {
            days: [],
            archive: [archivedRow],
            query: "",
            hasThreads: true,
            onQuery: () => undefined,
            renamingKey,
            onRenameStart: (k) => {
              renamingKey = k;
              draw();
            },
            onRenameClose: () => {
              renamingKey = null;
              draw();
            },
          }),
        );
      });
    draw();

    // Open Archive section, open row menu, verify Rename is enabled (not disabled).
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="history-archive-toggle"]')!.click();
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="row-more"]')!.click();
    });
    const menuRename = host.querySelector<HTMLButtonElement>('[data-testid="row-rename"]')!;
    expect(menuRename).toBeTruthy();
    expect(menuRename.getAttribute("aria-disabled")).toBeNull();

    // Click Rename -> opens inline input, Enter sets readOnly + aria-busy while saving, resolves cleanly.
    act(() => {
      menuRename.click();
    });
    const input = host.querySelector<HTMLInputElement>('[data-testid="row-rename-input"]')!;
    expect(input).toBeTruthy();
    expect(document.activeElement).toBe(input);
    act(() => {
      setInputValue(input, "Renamed archived chat");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(rename).toHaveBeenCalledWith("Renamed archived chat");
    expect(input.readOnly).toBe(true);
    expect(input.disabled).toBe(false);
    expect(input.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(input);

    await act(async () => {
      resolveSave("Renamed archived chat");
    });
    expect(host.querySelector('[data-testid="row-rename-input"]')).toBeNull();
  });
});
