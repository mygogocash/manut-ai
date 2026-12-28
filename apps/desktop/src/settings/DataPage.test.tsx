// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { DataPageView } from "./DataPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("DataPageView", () => {
  let host: HTMLDivElement;
  let root: Root;

  const q = <T extends HTMLElement>(testId: string) => host.querySelector<T>(`[data-testid="${testId}"]`);

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    setLang("en");
  });

  it("shows accurate storage banner, quiet Coming soon for unwired bulk delete, and signed-in delete account button", () => {
    const onOpenGeneralImport = vi.fn();
    const onOpenDeleteAccount = vi.fn();
    act(() => {
      root.render(
        <DataPageView
          workspaceName="Northlight Studio"
          accountStatus="signed_in"
          onOpenGeneralImport={onOpenGeneralImport}
          onOpenDeleteAccount={onOpenDeleteAccount}
        />,
      );
    });

    const banner = q("data-encryption-banner")!;
    expect(banner.className).toBe("st-u9-ban");
    expect(banner.textContent).toContain("How your data is stored on this computer");
    expect(banner.textContent).toContain("Connected offline cache is encrypted on macOS using your system keychain.");
    expect(q("data-local-chats-row")?.textContent).toContain("Coming soon");
    // When onConfirmDeleteChats is omitted, render quiet Coming soon instead of an active dead-end danger button.
    expect(q("data-delete-chats-soon")?.textContent).toBe("Coming soon");
    expect(q("data-delete-chats-open")).toBeNull();
    // No fabricated storage sizes.
    expect(host.textContent).not.toMatch(/\b\d+\s*(MB|GB|KB)\b/);

    act(() => q<HTMLButtonElement>("data-open-import")!.click());
    expect(onOpenGeneralImport).toHaveBeenCalledTimes(1);

    expect(q("data-delete-account-row")?.textContent).toContain("Review what goes and confirm before deleting your Manut AI account.");
    act(() => q<HTMLButtonElement>("data-delete-account-open")!.click());
    expect(onOpenDeleteAccount).toHaveBeenCalledTimes(1);
  });

  it("shows non-destructive delete-account status in Practice and signed-out modes", () => {
    for (const [accountStatus, expected] of [
      ["practice", "There is no account to delete. Practice mode keeps everything on this Mac."],
      ["signed_out", "You are not signed in, so there is no account here to delete."],
      ["deleted", "Your account is deleted."],
    ] as const) {
      act(() => {
        root.render(
          <DataPageView
            workspaceName="Northlight Studio"
            accountStatus={accountStatus}
            onOpenGeneralImport={() => {}}
            onOpenDeleteAccount={() => {}}
          />,
        );
      });
      expect(q("data-delete-account-open"), accountStatus).toBeNull();
      expect(q("data-delete-account-row")?.textContent, accountStatus).toContain(expected);
    }
  });

  it("enforces the typed workspace-name gate before confirming delete all chats, with keyboard focus return", () => {
    const onConfirmDeleteChats = vi.fn();
    act(() => {
      root.render(
        <DataPageView
          workspaceName="Northlight Studio"
          accountStatus="signed_in"
          onOpenGeneralImport={() => {}}
          onOpenDeleteAccount={() => {}}
          onConfirmDeleteChats={onConfirmDeleteChats}
        />,
      );
    });

    const opener = q<HTMLButtonElement>("data-delete-chats-open")!;
    act(() => opener.click());

    const dialog = q("delete-all-dialog")!;
    const input = q<HTMLInputElement>("delete-all-input")!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(input);

    // Submitting a mismatched name refuses and marks the field invalid.
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Wrong Name");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      q<HTMLButtonElement>("delete-all-confirm")!.click();
    });
    expect(onConfirmDeleteChats).not.toHaveBeenCalled();
    expect(q("delete-all-error")?.getAttribute("role")).toBe("alert");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(input);

    // Escape closes the dialog and returns focus to the opener button.
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(q("delete-all-dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Reopen and type matching name with outer spaces (NFC trim parity with sameName).
    act(() => opener.click());
    const input2 = q<HTMLInputElement>("delete-all-input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input2, "  Northlight Studio  ");
      input2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      q<HTMLButtonElement>("delete-all-confirm")!.click();
    });
    expect(onConfirmDeleteChats).toHaveBeenCalledTimes(1);
    expect(q("delete-all-dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("renders cleanly in all five locales without Buddy or Thai polite particles", () => {
    for (const lang of LANGS) {
      setLang(lang);
      act(() => {
        root.render(
          <DataPageView
            workspaceName="Northlight Studio"
            accountStatus="signed_in"
            onOpenGeneralImport={() => {}}
            onOpenDeleteAccount={() => {}}
          />,
        );
      });
      const text = host.textContent ?? "";
      expect(text, lang).toContain(t("set.data.encryptedTitle"));
      expect(text, lang).toContain(t("set.data.encryptedBody"));
      expect(text, lang).toContain(t("set.data.deleteAccountHint"));
      expect(text, lang).not.toMatch(/buddy/i);
      expect(text, lang).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
    }
  });
});
