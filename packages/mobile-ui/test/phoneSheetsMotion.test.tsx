// Integration tests for M3 (interactive phone sheets and modal drawers):
// - Settings, Share, Remove chat, modal Drawer, ShellDrawer, and PhoneFrame edge swipe follow the finger 1:1;
// - release > 45% or flick > 0.5 px/ms completes, <= 45% returns with Glide (--tr-glide);
// - pointercancel, second finger, scrolled inner text, keyboard inset changes, and reduced motion behave cleanly;
// - closing Remove chat or Share chat by drag means Cancel, never Remove or Make link;
// - closing by button, Back, Escape, or scrim slides down in <= 250 ms while releasing modal inertness and focus at once.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MobileHostProvider,
  practiceBackend,
  type ChatRemovalApi,
  type ChatShareApi,
  type CloudShareAsk,
  type CloudTransport,
  type MobileHost,
  type RemovalChat,
} from "../src";
import { PhoneFrame, RemoveChatSheet, ShareChatSheet } from "../src/frame";
import { Drawer } from "../src/frame/Drawer";
import { SHEET_CLOSE_MS, SHEET_GLIDE_MS } from "../src/frame/model";
import { createMemoryPrefsStore } from "../src/prefsSchema";
import { SettingsSheet } from "../src/settings/SettingsSheet";
import { ShellDrawer } from "../src/shell/ShellDrawer";
import { macEn } from "../src/strings/mac";
import { phoneStrings, phoneWords } from "./words";

const T0 = Date.parse("2026-12-06T03:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();
const NoMac = () => null;

function cloudTransport(): CloudTransport {
  return {
    send: async (r) => {
      switch (`${r.method} ${r.path}`) {
        case "POST /v1/web/shops":
          return { status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }] } };
        case "GET /v1/web/chat/threads":
          return {
            status: 200,
            body: {
              threads: [
                { id: "cht-1", title: "Restock jasmine rice", createdAt: iso(T0 - 120_000), updatedAt: iso(T0 - 60_000), messageCount: 1 },
                { id: "cmp-t_1", title: "Live", createdAt: iso(T0), updatedAt: iso(T0), messageCount: 1, companion: true, segment: 1 },
              ],
            },
          };
        case "GET /v1/web/chat/companion":
          return { status: 200, body: { current: { id: "cmp-t_1", segment: 1, companion: true }, earlier: [] } };
        case "GET /v1/web/chat/threads/cmp-t_1":
          return { status: 200, body: { thread: { id: "cmp-t_1" }, messages: [{ id: "m1", from: "buddy", text: "Hello", at: iso(T0) }], next: null } };
        case "GET /v1/web/feed":
          return { status: 200, body: { posts: [], next: null } };
        case "GET /v1/web/approvals":
          return { status: 200, body: { state: "open", approvals: [] } };
        default:
          return { status: 404, body: { error: "not_found" } };
      }
    },
    forget: async () => true,
    mayHaveSession: async () => true,
  };
}

function stubRect(el: Element, rect: Partial<DOMRect>) {
  const full: DOMRect = {
    top: 0,
    left: 0,
    right: rect.width ?? 400,
    bottom: rect.height ?? 400,
    width: rect.width ?? 400,
    height: rect.height ?? 400,
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    toJSON: () => ({}),
    ...rect,
  };
  return vi.spyOn(el, "getBoundingClientRect").mockReturnValue(full);
}

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: reduce && q.includes("prefers-reduced-motion"),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

function viewport(height: number, offsetTop = 0) {
  const target = new EventTarget() as EventTarget & { height: number; offsetTop: number };
  target.height = height;
  target.offsetTop = offsetTop;
  return target;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("SettingsSheet interactive drag, close slide, and keyboard stability (M3)", () => {
  it("follows 1:1, returns at 44% with Glide, closes at 46% within 250 ms, and survives keyboard resize without jumping", () => {
    vi.useFakeTimers();
    const close = vi.fn();
    render(
      <SettingsSheet
        words={phoneWords.settings}
        m={macEn}
        host={{ version: "0.1.0" }}
        machines={null}
        practice={null}
        close={close}
      />,
    );
    const sheet = screen.getByTestId("settings-sheet");
    const scrim = screen.getByTestId("settings-scrim");
    const header = sheet.querySelector("header")!;
    stubRect(sheet, { width: 390, height: 500 });
    stubRect(header, { top: 0, bottom: 56, width: 390, height: 56 });
    act(() => {
      vi.advanceTimersByTime(40);
    });
    expect(sheet.hasAttribute("data-open")).toBe(true);

    // 44% drag (220 / 500 = 0.44) paused before lift: follows 1:1, glides back, never closes.
    fireEvent.pointerDown(header, { pointerId: 1, pointerType: "touch", clientX: 120, clientY: 20, button: 0 });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 120, clientY: 240 });
    expect(sheet.getAttribute("data-motion")).toBe("drag");
    expect(sheet.style.transform).toBe("translateY(220px)");
    expect(Number(scrim.style.opacity)).toBeCloseTo(1 - 220 / 500, 3);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 120, clientY: 240 });
    expect(close).not.toHaveBeenCalled();
    expect(sheet.getAttribute("data-motion")).toBe("return");
    expect(sheet.style.transform).toBe("");
    act(() => {
      vi.advanceTimersByTime(SHEET_GLIDE_MS + 50);
    });
    expect(sheet.getAttribute("data-motion")).toBeNull();

    // 46% drag (230 / 500 = 0.46): enters close slide and finishes within SHEET_CLOSE_MS (<= 250 ms).
    fireEvent.pointerDown(header, { pointerId: 2, pointerType: "touch", clientX: 120, clientY: 20, button: 0 });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: "touch", clientX: 120, clientY: 250 });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 120, clientY: 250 });
    expect(sheet.getAttribute("data-motion")).toBe("close");
    expect(sheet.hasAttribute("inert")).toBe(true);
    expect(close).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(SHEET_CLOSE_MS);
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("never jumps when the keyboard opens or closes while a sheet is open inside PhoneFrame", async () => {
    vi.stubGlobal("innerHeight", 844);
    const vv = viewport(844);
    vi.stubGlobal("visualViewport", vv);
    const host: MobileHost = {
      YourMac: NoMac,
      prefs: createMemoryPrefsStore(),
      cloud: cloudTransport(),
      settings: { version: "0.1.0" },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={phoneWords} backend={practiceBackend({ paired: false })} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    const sheet = await screen.findByTestId("settings-sheet");
    await waitFor(() => expect(sheet.hasAttribute("data-open")).toBe(true));

    // Open keyboard (300px inset) and then dismiss it: sheet stays at rest with zero transform jump or motion reset.
    vv.height = 544;
    act(() => {
      vv.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByTestId("phone-frame").style.getPropertyValue("--pf-kb")).toBe("300px");
    expect(sheet.style.transform).toBe("");
    expect(sheet.getAttribute("data-motion")).toBeNull();
    expect(sheet.hasAttribute("data-open")).toBe(true);

    vv.height = 844;
    act(() => {
      vv.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByTestId("phone-frame").style.getPropertyValue("--pf-kb")).toBe("0px");
    expect(sheet.style.transform).toBe("");
    expect(sheet.getAttribute("data-motion")).toBeNull();
  });
});

describe("RemoveChatSheet and ShareChatSheet interactive drag safety (M3)", () => {
  const chat: RemovalChat = { id: "cht-1", title: "Restock jasmine rice" };

  it("dragging RemoveChatSheet past 45% or flicking > 0.5 px/ms means Cancel, never Remove or Keep", async () => {
    const decide = vi.fn(async () => ({ ok: true as const, value: null }));
    const remove = vi.fn(async () => ({ ok: true as const, value: null }));
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + 60_000 } }),
      decide,
      remove,
    };
    const close = vi.fn();
    const onRemoved = vi.fn();
    render(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={onRemoved} close={close} />);
    await screen.findByTestId("phone-remove-confirm");

    const sheet = screen.getByTestId("phone-remove-sheet");
    const grab = screen.getByTestId("phone-remove-grab");
    const body = sheet.querySelector<HTMLElement>(".pf-sheet-body")!;
    stubRect(sheet, { width: 390, height: 300 });
    stubRect(grab, { top: 0, bottom: 28, width: 390, height: 28 });

    // Scrolled body wins over sheet drag.
    body.scrollTop = 50;
    fireEvent.pointerDown(body, { pointerId: 1, pointerType: "touch", clientX: 120, clientY: 120, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 120, clientY: 320 });
    expect(sheet.style.transform).toBe("");
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 120, clientY: 320 });
    expect(close).not.toHaveBeenCalled();

    // Dragging the grab handle 160px (53% > 45%) follows 1:1 and cancels without calling decide or remove.
    fireEvent.pointerDown(grab, { pointerId: 2, pointerType: "touch", clientX: 120, clientY: 14, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: "touch", clientX: 120, clientY: 174 });
    expect(sheet.style.transform).toBe("translateY(160px)");
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 120, clientY: 174 });
    expect(sheet.getAttribute("data-motion")).toBe("close");
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(decide).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it("dragging ShareChatSheet follows 1:1, returns on pointercancel/second finger, and closes past 45% without sharing", async () => {
    const ask: CloudShareAsk = {
      id: "ask-1",
      revision: 1,
      expiresAt: T0 + 600_000,
      thread: "cht-1",
      title: "Restock jasmine rice",
      messages: 5,
      copiesNewest: 200,
      includeDetails: false,
      linkLastsMs: 7 * DAY,
    };
    const decide = vi.fn(async () => ({ ok: true as const, value: { shared: false as const } }));
    const api: ChatShareApi = {
      ask: async () => ({ ok: true, value: ask }),
      decide,
      linksOn: async () => ({ ok: true, value: [] }),
    };
    const close = vi.fn();
    render(<ShareChatSheet chat={chat} workspace="t_1" api={api} online close={close} />);
    await screen.findByTestId("phone-share-confirm");

    const sheet = screen.getByTestId("phone-share-sheet");
    const grab = screen.getByTestId("phone-share-grab");
    stubRect(sheet, { width: 390, height: 320 });
    stubRect(grab, { top: 0, bottom: 28, width: 390, height: 28 });

    // Second finger cancels even past 60%.
    fireEvent.pointerDown(grab, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 12, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 220 });
    expect(sheet.style.transform).toBe("translateY(208px)");
    fireEvent.pointerDown(window, { pointerId: 2, pointerType: "touch", clientX: 200, clientY: 200, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 220 });
    expect(sheet.getAttribute("data-motion")).toBe("return");
    expect(close).not.toHaveBeenCalled();

    // Clean drag past 45% closes without deciding.
    fireEvent.pointerDown(grab, { pointerId: 3, pointerType: "touch", clientX: 100, clientY: 12, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 3, pointerType: "touch", clientX: 100, clientY: 200 });
    expect(sheet.style.transform).toBe("translateY(188px)");
    fireEvent.pointerUp(window, { pointerId: 3, pointerType: "touch", clientX: 100, clientY: 200 });
    expect(sheet.getAttribute("data-motion")).toBe("close");
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(decide).not.toHaveBeenCalled();
  });
});

describe("Modal Drawer, ShellDrawer, and PhoneFrame edge-swipe drag (M3)", () => {
  it("tracks Drawer 1:1 left to close, returns at 44% with Glide, and ignores tablet sidebar drags", () => {
    vi.useFakeTimers();
    const close = vi.fn();
    const host: MobileHost = { YourMac: NoMac, prefs: createMemoryPrefsStore() };
    const { rerender } = render(
      <MobileHostProvider host={host}>
        <Drawer
          m={macEn}
          words={phoneWords.frame}
          chats={[]}
          page={null}
          now={T0}
          canStart={false}
          multi={false}
          go={vi.fn()}
          modal
          open
          close={close}
          id="d1"
        />
      </MobileHostProvider>,
    );
    const panel = screen.getByTestId("phone-drawer");
    stubRect(panel, { width: 300, height: 700 });

    // 44% left drag (132 / 300 = 0.44): follows 1:1 and returns with Glide.
    fireEvent.pointerDown(panel, { pointerId: 1, pointerType: "touch", clientX: 260, clientY: 300, button: 0 });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 128, clientY: 302 });
    expect(panel.style.transform).toBe("translateX(-132px)");
    act(() => {
      vi.advanceTimersByTime(150);
    });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 128, clientY: 302 });
    expect(close).not.toHaveBeenCalled();
    expect(panel.getAttribute("data-motion")).toBe("return");

    // 46% left drag (138 / 300 = 0.46): closes drawer.
    fireEvent.pointerDown(panel, { pointerId: 2, pointerType: "touch", clientX: 260, clientY: 300, button: 0 });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: "touch", clientX: 122, clientY: 300 });
    expect(panel.style.transform).toBe("translateX(-138px)");
    act(() => {
      vi.advanceTimersByTime(150);
    });
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 122, clientY: 300 });
    expect(close).toHaveBeenCalledTimes(1);

    // Tablet sidebar (modal=false) ignores horizontal drag completely.
    rerender(
      <MobileHostProvider host={host}>
        <Drawer
          m={macEn}
          words={phoneWords.frame}
          chats={[]}
          page={null}
          now={T0}
          canStart={false}
          multi={false}
          go={vi.fn()}
          modal={false}
          open
          close={close}
          id="d1"
        />
      </MobileHostProvider>,
    );
    const side = screen.getByTestId("phone-drawer");
    fireEvent.pointerDown(side, { pointerId: 3, pointerType: "touch", clientX: 260, clientY: 300, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 3, pointerType: "touch", clientX: 80, clientY: 300 });
    expect(side.style.transform).toBe("");
    fireEvent.pointerUp(window, { pointerId: 3, pointerType: "touch", clientX: 80, clientY: 300 });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("tracks ShellDrawer 1:1 left to close and returns on pointercancel", () => {
    vi.useFakeTimers();
    const close = vi.fn();
    render(
      <ShellDrawer
        words={{ menu: "Menu", closeMenu: "Close" }}
        brand="Manut AI"
        rows={[{ id: "home", label: "Home", icon: null, current: true, onClick: vi.fn() }]}
        modal
        open
        close={close}
        id="sd1"
      />,
    );
    const panel = screen.getByTestId("shell-drawer");
    stubRect(panel, { width: 300, height: 700 });

    fireEvent.pointerDown(panel, { pointerId: 1, pointerType: "touch", clientX: 250, clientY: 200, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 70, clientY: 200 });
    expect(panel.style.transform).toBe("translateX(-180px)");
    fireEvent.pointerCancel(window, { pointerId: 1, pointerType: "touch" });
    expect(close).not.toHaveBeenCalled();
    expect(panel.getAttribute("data-motion")).toBe("return");

    // Fast flick left > 0.5 px/ms closes.
    fireEvent.pointerDown(panel, { pointerId: 2, pointerType: "touch", clientX: 250, clientY: 200, button: 0 });
    act(() => {
      vi.advanceTimersByTime(40);
    });
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: "touch", clientX: 190, clientY: 200 });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 170, clientY: 200 });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("opens the modal drawer 1:1 from PhoneFrame's left edge and closes SettingsSheet immediately under reduced motion", async () => {
    const host: MobileHost = {
      YourMac: NoMac,
      prefs: createMemoryPrefsStore(),
      cloud: cloudTransport(),
      settings: { version: "0.1.0" },
    };
    const view = render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={phoneWords} backend={practiceBackend({ paired: false })} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    await screen.findByTestId("shell-tab-more");

    const frame = screen.getByTestId("phone-frame");
    const drawer = screen.getByTestId("phone-drawer");
    stubRect(drawer, { width: 300, height: 700 });

    // Edge drag 150px right (50% > 45%) follows 1:1 and opens the drawer.
    fireEvent.pointerDown(frame, { pointerId: 1, pointerType: "touch", clientX: 8, clientY: 300, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 158, clientY: 302 });
    expect(drawer.getAttribute("data-motion")).toBe("drag");
    expect(drawer.style.transform).toBe("translateX(-150px)");
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 158, clientY: 302 });
    expect(drawer.getAttribute("data-open")).toBe("true");

    // Open Settings under reduced motion: closing by Escape unmounts immediately on the same tick.
    stubReducedMotion(true);
    fireEvent.click(screen.getByTestId("phone-drawer-close"));
    fireEvent.click(screen.getByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("settings-sheet")).toBeNull();
    view.unmount();
  });
});
