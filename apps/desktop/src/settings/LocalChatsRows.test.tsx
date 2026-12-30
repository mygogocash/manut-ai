// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalChatsRowsView } from "./LocalChatsRows";
import { LocalChatBanners } from "../chat/LocalChatBanners";
import {
  MAIN_BUDDY_CHAT_ID,
  markLocalChatFull,
  resetLocalChatUiState,
  setLocalChatStorageStatus,
} from "../runtime/localChatLog";
import { t } from "../i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  resetLocalChatUiState();
});

const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("LocalChatsRows and LocalChatBanners (item 400)", () => {
  it("supports keyboard-only dialog traversal (Tab, Shift+Tab, Escape) and restores focus to opener on every close", async () => {
    const deleteAll = vi.fn(async () => {});
    const onDeleted = vi.fn();
    await act(async () => {
      root.render(<LocalChatsRowsView host={{ chatLogDeleteAll: deleteAll }} onDeleted={onDeleted} />);
    });

    const trigger = byId("lchat-delete-btn")!;
    expect(byId("set-local-chats")!.textContent).toContain(t("lchat.signOutNote"));
    expect(byId("set-local-chats")!.textContent).toContain(t("lchat.contextNote"));
    trigger.focus();
    await act(async () => {
      trigger.click();
    });

    const dialog = byId("lchat-delete-dialog")!;
    const confirmBtn = byId("lchat-delete-confirm")!;
    const cancelBtn = byId("lchat-delete-cancel")!;

    // Safe default: Cancel gets initial focus.
    expect(document.activeElement).toBe(cancelBtn);

    // Tab wraps from Cancel (last) to Confirm (first).
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(confirmBtn);

    // Shift+Tab wraps back from Confirm (first) to Cancel (last).
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(cancelBtn);

    // Escape closes without calling delete and returns focus to trigger.
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(byId("lchat-delete-dialog")).toBeNull();
    expect(deleteAll).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);

    // Reopen and press Cancel button: returns focus to trigger.
    await act(async () => {
      trigger.click();
    });
    await act(async () => {
      byId("lchat-delete-cancel")!.click();
    });
    expect(byId("lchat-delete-dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Reopen and confirm deletion: invokes deleteAll, announces status, restores focus.
    await act(async () => {
      trigger.click();
    });
    await act(async () => {
      byId("lchat-delete-confirm")!.click();
    });
    expect(deleteAll).toHaveBeenCalledTimes(1);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(byId("lchat-delete-status")!.textContent).toBe(t("lchat.deleted"));
    expect(byId("lchat-delete-dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("shows failure status, clears busy, and restores focus when deleteAll rejects", async () => {
    const deleteAll = vi.fn(async () => {
      throw new Error("keychain");
    });
    await act(async () => {
      root.render(<LocalChatsRowsView host={{ chatLogDeleteAll: deleteAll }} />);
    });
    const trigger = byId("lchat-delete-btn") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });
    await act(async () => {
      byId("lchat-delete-confirm")!.click();
    });
    expect(byId("lchat-delete-status")!.textContent).toBe(t("lchat.deleteFailed"));
    expect(byId("lchat-delete-dialog")).toBeNull();
    expect(trigger.disabled).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("renders non-keychain notice and 32 MB full banner with New chat action", async () => {
    const onNewChat = vi.fn();
    setLocalChatStorageStatus("unavailable");
    markLocalChatFull(MAIN_BUDDY_CHAT_ID);

    await act(async () => {
      root.render(<LocalChatBanners botName="buddy" chatId={MAIN_BUDDY_CHAT_ID} onNewChat={onNewChat} />);
    });
    expect(byId("chat-not-kept")!.textContent).toContain(t("chat.notKeptHere"));
    expect(byId("chat-local-full")!.textContent).toContain(t("chat.localFull"));
    await act(async () => {
      byId("chat-full-new")!.click();
    });
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });
});
