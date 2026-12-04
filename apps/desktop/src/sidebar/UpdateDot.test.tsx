// @vitest-environment jsdom
// The quiet dot after the person's name when an update is ready (UpdateDot.tsx, item 326, the flow's Updates): drawn for a version that is
// ready and for nothing else, kept from the eye's reader, and read after the name as "update ready".
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import { installUpdate, resetUpdates } from "./updateState";
import type { PendingUpdate, UpdateHost } from "./updater";
import { UpdateDot } from "./UpdateDot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../app/resumeBoot", () => ({ saveResumeNow: vi.fn() }));

describe("the quiet dot on the person's name", () => {
  let host: HTMLDivElement;
  let root: Root;
  const pending = (version: string, install: PendingUpdate["install"] = async () => {}): PendingUpdate => ({ version, install });
  const withHost = (over: Partial<UpdateHost> = {}) => {
    (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost = { check: async () => null, relaunch: vi.fn(async () => {}), version: async () => "1.7.2", ...over };
  };
  /** The account button as the side menu draws it, with the dot inside it: its text is what a screen reader reads as its name. */
  const draw = () =>
    act(async () => {
      root.render(
        <button type="button" data-testid="acct">
          <span aria-hidden="true">F</span>
          <span>Fon</span>
          <span className="vh">, Settings</span>
          <UpdateDot />
        </button>,
      );
    });
  const dot = () => host.querySelector<HTMLElement>('[data-testid="update-dot"]');
  const name = () => host.querySelector('[data-testid="acct"]')!.textContent?.replace(/^F/, "");

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    delete (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost;
    resetUpdates();
    act(() => root.unmount());
    host.remove();
  });

  it("is drawn for a version that is ready, left out of what the eye's reader says, and adds update ready after the name", async () => {
    withHost({ check: async () => pending("1.8.0") });
    await draw();
    expect(dot()).not.toBeNull();
    expect(dot()?.getAttribute("aria-hidden")).toBe("true");
    expect(name()).toBe("Fon, Settings, update ready");
  });

  it("is not drawn when nothing newer is out, and the name is as it was", async () => {
    withHost();
    await draw();
    expect(dot()).toBeNull();
    expect(name()).toBe("Fon, Settings");
  });

  it("is not drawn in a build with no updater, a browser", async () => {
    await draw();
    expect(dot()).toBeNull();
    expect(name()).toBe("Fon, Settings");
  });

  it("goes while the update downloads, and for one that failed: those are the button's and the page's to say", async () => {
    const update = pending("1.8.0", () => new Promise<void>(() => {}));
    withHost({ check: async () => update });
    await draw();
    expect(dot()).not.toBeNull();
    await act(async () => {
      void installUpdate(update);
    });
    expect(dot()).toBeNull();
    expect(name()).toBe("Fon, Settings");

    resetUpdates();
    const broken = pending("1.8.0", async () => {
      throw new Error("The signature did not match");
    });
    withHost({ check: async () => broken });
    await draw();
    await act(async () => {
      await installUpdate(broken);
    });
    expect(dot()).toBeNull();
  });

  it("has its words in all four dictionaries", () => {
    for (const lang of LANGS) expect(DICT[lang]["upd.dotName"], lang).toBeTruthy();
    for (const lang of LANGS.filter((l) => l !== "en")) expect(DICT[lang]["upd.dotName"], lang).not.toBe(DICT.en["upd.dotName"]);
  });
});
