// @vitest-environment jsdom
// A member's own picture in `Avatar` (item 238h): read once per shop, member and revision, never kept when the read did not give one
// (so a picture missed while the link was down shows once it is back), and never taken from another shop that holds the same member at
// the same revision (the API gives each shop its own revisions, so two shops can meet on one).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "../lib/protocol";
import type { Action } from "../state/reducer";
import { getStore } from "../state/store";
import { Avatar } from "./Avatar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (name: string, rev: number | null) => ({ name, display_name: name, status: "online", running: false, avatar_rev: rev }) as unknown as Bot;
const shops = (current: string): Action => ({ type: "shops", list: [], current, left: [] });
const picture = (tag: string) => `data:image/png;base64,${tag}`;

describe("a member's own picture", () => {
  let host: HTMLDivElement;
  let root: Root;
  const img = () => host.querySelector<HTMLImageElement>("img.ui-av-pic")?.getAttribute("src") ?? null;
  const mount = async (name: string) => {
    await act(async () => {
      root.render(<Avatar bot={name} size={32} />);
    });
  };

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("is read again on the next mount when the first read failed, and kept once it was read", async () => {
    const store = getStore();
    store.dispatch({ type: "bots", bots: [bot("buddy", null), bot("nam", 7001)] });
    store.dispatch(shops("shop-retry"));
    const read = vi.spyOn(store.actions, "avatarOf").mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ rev: 7001, data: picture("AAAA") });

    await mount("nam");
    expect(img()).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount("nam");
    expect(read).toHaveBeenCalledTimes(2);
    expect(img()).toBe(picture("AAAA"));

    // Read, so a remount asks no more.
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount("nam");
    expect(read).toHaveBeenCalledTimes(2);
    expect(img()).toBe(picture("AAAA"));
  });

  it("is read again for another shop that holds the same member at the same revision", async () => {
    const store = getStore();
    store.dispatch({ type: "bots", bots: [bot("buddy", null), bot("pim", 7002)] });
    store.dispatch(shops("shop-a"));
    const read = vi.spyOn(store.actions, "avatarOf").mockResolvedValueOnce({ rev: 7002, data: picture("AAAA") }).mockResolvedValueOnce({ rev: 7002, data: picture("BBBB") });

    await mount("pim");
    expect(img()).toBe(picture("AAAA"));
    await act(async () => {
      store.dispatch(shops("shop-b"));
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(img()).toBe(picture("BBBB"));
  });
});
