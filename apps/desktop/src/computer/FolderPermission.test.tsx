// @vitest-environment jsdom
// The folder-permission page (item 324b): what it says, how the button opens the pane, and which errors it takes for a refusal.
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FolderPermission, folderRefused, openFolders } from "./FolderPermission";
import type { ComputerShell } from "./computer";

const shell = (open: ComputerShell["open"]): ComputerShell => ({ status: async () => ({ accessibility: false, screen: false, signed: false }), open });

describe("the folder-permission page", () => {
  it("names the folder and offers the button, with no failure line to begin with", () => {
    const html = renderToString(<FolderPermission folder="Documents" />);
    expect(html).toContain("Documents");
    expect(html).toContain('data-testid="folder-permission-open"');
    expect(html).toContain("Open System Settings");
    expect(html).not.toContain("folder-permission-failed");
  });

  it("opens Files and Folders by its name only", async () => {
    const open = vi.fn().mockResolvedValue(undefined);
    expect(await openFolders(shell(open))).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith("folders");
  });

  it("reports a pane that would not open, and works again on the next try", async () => {
    const open = vi.fn().mockRejectedValueOnce(new Error("Computer use is on the Mac only")).mockResolvedValueOnce(undefined);
    const s = shell(open);
    expect(await openFolders(s)).toBe(false);
    expect(await openFolders(s)).toBe(true);
  });
});

describe("folderRefused", () => {
  it("takes the OS's refusal in each shape it arrives, and nothing else", () => {
    for (const e of ["Operation not permitted (os error 1)", new Error("EPERM: operation not permitted, scandir"), "Permission denied", "PermissionDenied", "EACCES"]) {
      expect(folderRefused(e), String(e)).toBe(true);
    }
    for (const e of ["No such file or directory", new Error("timeout"), "", null, undefined, 42, "properties"]) {
      expect(folderRefused(e), String(e)).toBe(false);
    }
  });
});

describe("ordering of presses (item 324b, #710)", () => {
  it("shows only the latest press's result, however the presses settle", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const settle: Array<(ok: boolean) => void> = [];
    const s = shell(() => new Promise<void>((res, rej) => settle.push((ok) => (ok ? res() : rej(new Error("no"))))));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<FolderPermission folder="Docs" shell={s} />));
    const press = () => act(() => host.querySelector<HTMLButtonElement>('[data-testid="folder-permission-open"]')!.click());
    press();
    press();
    // the later press succeeds first; the earlier one then fails, which must not show a failure
    await act(async () => settle[1]!(true));
    await act(async () => settle[0]!(false));
    expect(host.querySelector('[data-testid="folder-permission-failed"]')).toBeNull();
    act(() => root.unmount());
    host.remove();
  });
});
