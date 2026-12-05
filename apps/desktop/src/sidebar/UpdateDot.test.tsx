// @vitest-environment jsdom
// The quiet dot after the person's name when an update is ready (UpdateDot.tsx, item 326, the flow's Updates), drawn where it lives, on
// the account menu's button: drawn for a version that is ready and for nothing else, kept from the eye's reader, and said in the
// button's name as "update ready".
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import { AccountMenu } from "./AccountMenu";
import { installUpdate, resetUpdates } from "./updateState";
import type { PendingUpdate, UpdateHost } from "./updater";
import { accountName } from "./UpdateDot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../app/resumeBoot", () => ({ saveResumeNow: vi.fn() }));

describe("the quiet dot on the person's name", () => {
  let host: HTMLDivElement;
  let root: Root;
  const pending = (version: string, install: PendingUpdate["install"] = async () => {}): PendingUpdate => ({ version, install });
  const withHost = (over: Partial<UpdateHost> = {}) => {
    (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost = { check: async () => null, relaunch: vi.fn(async () => {}), version: async () => "1.7.2", ...over };
  };
  /** The account menu as the side menu draws it. */
  const draw = () =>
    act(async () => {
      root.render(
        <AccountMenu account={{ name: "Fon", initial: "F" }} settings={false} lang="en" signedIn={false} onSettings={() => {}} onLanguage={() => {}} onKeySheet={() => {}} onReport={() => {}} onSignOut={() => {}} />,
      );
    });
  const button = () => host.querySelector<HTMLElement>('[data-testid="nav-settings"]')!;
  const dot = () => host.querySelector<HTMLElement>('[data-testid="update-dot"]');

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

  it("is drawn for a version that is ready, left out of what the eye's reader says, and adds update ready to the button's name", async () => {
    withHost({ check: async () => pending("1.8.0") });
    await draw();
    expect(dot()).not.toBeNull();
    expect(dot()?.getAttribute("aria-hidden")).toBe("true");
    // after the name, inside the button, where a person looks for it
    expect(dot()?.parentElement).toBe(button());
    expect(dot()?.previousElementSibling?.textContent).toBe("Fon");
    expect(button().getAttribute("aria-label")).toBe("Account: Fon, update ready");
  });

  it("is not drawn when nothing newer is out, and the name is as it was", async () => {
    withHost();
    await draw();
    expect(dot()).toBeNull();
    expect(button().getAttribute("aria-label")).toBe("Account: Fon");
  });

  it("is not drawn in a build with no updater, a browser", async () => {
    await draw();
    expect(dot()).toBeNull();
    expect(button().getAttribute("aria-label")).toBe("Account: Fon");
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
    expect(button().getAttribute("aria-label")).toBe("Account: Fon");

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

  it("says update ready after the name in each language", () => {
    expect(accountName("Account: Fon", false)).toBe("Account: Fon");
    for (const lang of LANGS) {
      setLang(lang);
      expect(DICT[lang]["upd.dotName"], lang).toBeTruthy();
      expect(accountName("Account: Fon", true), lang).toBe(`Account: Fon, ${DICT[lang]["upd.dotName"]}`);
    }
    for (const lang of LANGS.filter((l) => l !== "en")) expect(DICT[lang]["upd.dotName"], lang).not.toBe(DICT.en["upd.dotName"]);
  });
});
