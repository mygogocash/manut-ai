// The store's look on the screen (src/settings/useLook.tsx, item 340): what Settings changes in the prefs store reaches the
// attributes the kit's stylesheets read, a default session sets none, and the page is given back as it was.
import { act, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { MobileHostProvider } from "../src/host";
import { createMemoryPrefsStore } from "../src/prefsSchema";
import { AppliedLook, useSettingsPrefs } from "../src/settings/useLook";

function page(store = createMemoryPrefsStore()) {
  const view = render(
    <MobileHostProvider host={{ YourMac: () => null, prefs: store }}>
      <div className="r" data-t="light" data-testid="root">
        <AppliedLook />
      </div>
    </MobileHostProvider>,
  );
  return { store, root: view.getByTestId("root"), ...view };
}

afterEach(() => document.documentElement.removeAttribute("data-text"));

describe("AppliedLook", () => {
  it("sets nothing in a default session", () => {
    const { root } = page();
    expect(root.getAttribute("data-t")).toBe("light");
    expect(root.hasAttribute("data-oled")).toBe(false);
    expect(document.documentElement.hasAttribute("data-text")).toBe(false);
  });

  it("puts the chosen theme, pure black and text size where the kit reads them, and takes them back", async () => {
    const { store, root, unmount } = page();
    await act(async () => {
      await store.update({ theme: "dark", oledDark: true, textSize: "large" });
    });
    expect(root.getAttribute("data-t")).toBe("dark");
    expect(root.getAttribute("data-oled")).toBe("true");
    expect(document.documentElement.getAttribute("data-text")).toBe("large");
    await act(async () => {
      await store.update({ theme: "system", oledDark: false, textSize: "medium" });
    });
    expect(root.getAttribute("data-t")).toBe("light");
    expect(root.hasAttribute("data-oled")).toBe(false);
    expect(document.documentElement.hasAttribute("data-text")).toBe(false);
    await act(async () => {
      await store.update({ textSize: "largest" });
    });
    expect(document.documentElement.getAttribute("data-text")).toBe("largest");
    await act(async () => {
      await store.update({ textSize: "small" });
    });
    unmount();
    expect(document.documentElement.hasAttribute("data-text")).toBe(false);
  });
});

describe("useSettingsPrefs", () => {
  it("reads the store's three look prefs and changes them through the store", async () => {
    const store = createMemoryPrefsStore();
    const wrapper = ({ children }: { children: ReactNode }) => <MobileHostProvider host={{ YourMac: () => null, prefs: store }}>{children}</MobileHostProvider>;
    const { result } = renderHook(() => useSettingsPrefs(), { wrapper });
    expect(result.current).toMatchObject({ theme: "system", oledDark: false, textSize: "medium" });
    await act(async () => {
      result.current.set({ theme: "dark" });
    });
    expect(result.current.theme).toBe("dark");
    expect(store.get().theme).toBe("dark");
  });
});

describe("a host that gives no prefs store", () => {
  it("shares one fallback store between Settings and the page, so a change in Settings reaches the look", async () => {
    const view = render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <div className="r" data-t="light" data-testid="root">
          <AppliedLook />
          <Probe />
        </div>
      </MobileHostProvider>,
    );
    await act(async () => {
      view.getByTestId("dark").click();
    });
    expect(view.getByTestId("root").getAttribute("data-t")).toBe("dark");
  });
});

function Probe() {
  const prefs = useSettingsPrefs();
  return <button data-testid="dark" onClick={() => prefs.set({ theme: "dark" })} />;
}

describe("an OS theme change while Light or Dark is chosen", () => {
  it("does not replace the explicit choice, and gives back the host's value once the choice ends", async () => {
    const { store, root } = page();
    await act(async () => {
      await store.update({ theme: "dark" });
    });
    // The host's own writer follows the OS setting, as OwnerApp's `data-t={scheme}` does.
    await act(async () => {
      root.setAttribute("data-t", "light");
      await Promise.resolve();
    });
    expect(root.getAttribute("data-t")).toBe("dark");
    await act(async () => {
      await store.update({ theme: "system" });
    });
    expect(root.getAttribute("data-t")).toBe("light");
  });

  it("keeps a host change that matches the explicit choice as the value to give back", async () => {
    const { store, root } = page();
    await act(async () => {
      await store.update({ theme: "dark" });
    });
    // The host goes Dark while the person has Dark chosen: the attribute already reads dark, but this is the host's newest value.
    await act(async () => {
      root.setAttribute("data-t", "dark");
      await Promise.resolve();
    });
    await act(async () => {
      await store.update({ theme: "system" });
    });
    expect(root.getAttribute("data-t")).toBe("dark");
  });
});
