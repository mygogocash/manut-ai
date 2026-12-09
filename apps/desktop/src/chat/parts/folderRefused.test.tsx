// @vitest-environment jsdom
// Item 324c: the folder the person just chose is read once, and a read macOS refuses shows the folder-permission page in the box
// instead of a chip. Every other outcome keeps the folder as before, and a late answer changes nothing.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import type { FolderRead } from "../../computer/folderRead";
import { getStore } from "../../state/store";
import { Composer } from "./Composer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const probe = vi.hoisted(() => vi.fn<(path: string) => Promise<FolderRead>>());
vi.mock("../../computer/folderRead", async (orig) => ({ ...(await orig<typeof import("../../computer/folderRead")>()), probeFolder: probe }));

const bot: Bot = { name: "agent:s1", display_name: "Claude Code", is_default: false, model: "", provider: "", description: "", status: "online", running: false };

describe("a folder macOS refuses", () => {
  let host: HTMLDivElement;
  let root: Root;
  const draw = (onFolder: () => Promise<string | null>, name = bot.name) =>
    act(async () => {
      root.render(<Composer bot={{ ...bot, name }} running={false} offline={false} onSend={() => undefined} onStop={() => undefined} onFolder={onFolder} />);
    });
  const choose = async () => {
    await act(async () => host.querySelector<HTMLElement>('[data-testid="attach"]')!.click());
    await act(async () => host.querySelector<HTMLElement>('[data-testid="attach-folder"]')!.click());
  };
  const page = () => host.querySelector('[data-testid="folder-permission"]');

  beforeEach(() => {
    setLang("en");
    probe.mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows the page with the folder's own name and no chip", async () => {
    probe.mockResolvedValue("folderRefused");
    await draw(async () => "/Users/fon/Documents");
    await choose();
    expect(page()?.textContent).toContain("Documents");
    expect(page()?.textContent).not.toContain("/Users/fon");
    expect(host.textContent).not.toContain("/Users/fon/Documents");
    expect(host.querySelector('[data-testid="folder-permission-open"]')).not.toBeNull();
  });

  it("keeps the folder as a chip, with no page, for a read, an empty folder, a missing one and any other failure", async () => {
    for (const outcome of ["read", "empty", "missing", "failed", "unknown"] as const) {
      probe.mockResolvedValue(outcome);
      await draw(async () => "/Users/fon/Projects");
      await choose();
      expect(page(), outcome).toBeNull();
      expect(host.textContent, outcome).toContain("Projects");
      await act(async () => root.render(<div />));
    }
  });

  it("takes the page away when the next pick reads", async () => {
    probe.mockResolvedValueOnce("folderRefused").mockResolvedValueOnce("read");
    await draw(async () => "/Users/fon/Desktop");
    await choose();
    expect(page()).not.toBeNull();
    await choose();
    expect(page()).toBeNull();
  });

  it("drops a read that answers after the person switched to another chat", async () => {
    let answer: (r: FolderRead) => void = () => undefined;
    probe.mockReturnValue(new Promise<FolderRead>((r) => (answer = r)));
    await draw(async () => "/Users/fon/Downloads");
    await choose();
    await draw(async () => null, "agent:s2");
    await act(async () => answer("folderRefused"));
    expect(page()).toBeNull();
  });

  const inShop = (current: string) => act(async () => getStore().dispatch({ type: "shops", list: [], current, left: [] }));

  it("drops a read that answers after the person switched workspace, with the same member still open (CodeRabbit on #950)", async () => {
    await inShop("shop-a");
    let answer: (r: FolderRead) => void = () => undefined;
    probe.mockReturnValue(new Promise<FolderRead>((r) => (answer = r)));
    await draw(async () => "/Users/fon/Projects");
    await choose();
    await inShop("shop-b");
    await act(async () => answer("read"));
    expect(host.textContent).not.toContain("Projects");
  });

  it("takes a folder added before off the chips when it is refused now (CodeRabbit on #950)", async () => {
    probe.mockResolvedValueOnce("read").mockResolvedValueOnce("folderRefused");
    await draw(async () => "/Users/fon/Desktop");
    await choose();
    expect(host.textContent).toContain("Desktop");
    await choose();
    expect(page()).not.toBeNull();
    expect(host.querySelector('[data-testid="folder-chips"]')).toBeNull();
  });
});
