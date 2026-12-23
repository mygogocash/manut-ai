// The app's one screen (src/PhoneApp.tsx): the chat-first frame (@manut/mobile-ui/frame) over the web app's Your Mac
// pages, the pairing screen with "Try without a Mac" when no Mac is paired, Practice mode and back, a build with no API that
// is practice only, Face ID closed and asked again, and the iPad's one column in the More page.
import type { PhoneSocket } from "@manut/machine-client";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import machinesCss from "../../../packages/mobile-ui/src/mac/machines.css?raw";
import { PRACTICE_DIGITS, cloudEn } from "@manut/mobile-ui";
import { phoneApi, type PhoneApi } from "../src/api";
import { memoryKeychain, type KeptDocument } from "../src/keychain";
import frameCss from "../../../packages/mobile-ui/src/frame/frame.css?raw";
import { PhoneApp } from "../src/PhoneApp";
import { phoneSetup, VaultWatch } from "../src/setup";
import { phoneStrings, phoneWords as w } from "../src/strings";

const s = phoneStrings();
const m = s.mac;
const f = w.frame;

/** A socket that never opens: the live pages wait on it, and nothing leaves the test. */
const dialled: string[] = [];
const neverOpens = (url: string): PhoneSocket => {
  dialled.push(url);
  return { send: () => undefined, close: () => undefined, onmessage: null, onclose: null };
};

const ONE_MAC: KeptDocument = {
  v: 1,
  machines: [
    {
      host: "A".repeat(43),
      device: "0F8FAD5B-D9CB-469F-A165-70867728950E",
      token: "A".repeat(43),
      k: "11".repeat(32),
      credential: "AQEBAQEBAQEBAQEBAQEBAQ",
      rpId: "dev.manut.xyz",
      pairedAt: 1_764_700_000_000,
    },
  ],
  spent: [],
};

function show(options: { apiOrigin?: string | undefined; keychain?: ReturnType<typeof memoryKeychain>; api?: PhoneApi; initialRoute?: string | null } = {}) {
  const watch = new VaultWatch();
  const keychain = options.keychain ?? memoryKeychain();
  const setup = phoneSetup({
    apiOrigin: "apiOrigin" in options ? options.apiOrigin : "https://dev.manut.xyz",
    label: m.passkeyName,
    reason: w.unlockReason,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)",
    watch,
    keychain,
    connect: neverOpens,
    ...(options.api ? { api: options.api } : {}),
  });
  const view = render(<PhoneApp s={s} words={w} setup={setup} watch={watch} {...(options.initialRoute !== undefined ? { initialRoute: options.initialRoute } : {})} />);
  return { keychain, view };
}

beforeEach(() => {
  dialled.length = 0;
  // The relay's switch is the API's health answer; the test answers it here, so nothing is fetched.
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the app's screen", () => {
  it("opens on the pairing screen with Try without a Mac when no Mac is paired", async () => {
    const { view } = show();
    expect(await screen.findByRole("heading", { name: m.scanTitle })).toBeTruthy();
    // jsdom has no code reader either, so the pages say so, in the app's words.
    expect(await screen.findByText(m.noScanner)).toBeTruthy();
    const offer = await screen.findByTestId("phone-try");
    expect(within(offer).getByRole("heading", { name: w.tryWithoutMac })).toBeTruthy();
    // before a Mac is paired there is no chat to open: the bare frame holds the pairing screen, with no drawer to open
    expect(view.container.querySelector("main.pf.pf-bare")).toBeTruthy();
    expect(view.container.querySelector(".pf-title")?.textContent).toBe("Manut AI");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(m.title);
    expect(screen.queryByTestId("phone-menu")).toBeNull();
    expect(view.container.querySelector(".r[data-t]")).toBeTruthy();
    expect(dialled).toEqual([]);
  });

  it("goes into Practice mode and back, with the pretend Mac's whole pairing on the way", async () => {
    show();
    fireEvent.click(within(await screen.findByTestId("phone-try")).getByRole("button", { name: w.tryWithoutMac }));
    expect(await screen.findByText(m.practice)).toBeTruthy();
    expect(screen.queryByTestId("phone-try")).toBeNull();
    fireEvent.change(await screen.findByLabelText(m.pasteLabel), { target: { value: "practice" } });
    fireEvent.click(screen.getByRole("button", { name: m.pair }));
    expect(await screen.findByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: m.practiceTypeDigits }));
    fireEvent.click(await screen.findByRole("button", { name: m.makePasskey }));
    // The pretend Mac has a chat that needs the person: the app opens on it, with its approval as a sheet.
    const sheet = await screen.findByTestId("phone-sheet", {}, { timeout: 5_000 });
    expect(screen.getByTestId("phone-title").textContent).toBe("December client update");
    // Practice says so for as long as it lasts, at the top of every page, with the way out of it.
    expect(screen.getByTestId("phone-practice-note").textContent).toContain(w.frame["phone.practiceNote"]);
    // Answer is all the app does, so Practice shows no Work control either.
    expect(screen.queryByRole("button", { name: m.newThread })).toBeNull();
    expect(screen.queryByTestId("phone-new")).toBeNull();
    // The sheet holds the page still until it is closed, which answers nothing.
    fireEvent.click(within(sheet).getByTestId("phone-sheet-later"));
    await vi.waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    fireEvent.click(screen.getByTestId("phone-leave-practice"));
    expect(await screen.findByTestId("phone-try")).toBeTruthy();
    expect(screen.queryByText(m.practice)).toBeNull();
    expect(dialled).toEqual([]);
  }, 15_000);

  it("does not offer practice once a Mac is paired", async () => {
    const { keychain } = show({ keychain: memoryKeychain(JSON.stringify(ONE_MAC)) });
    await vi.waitFor(() => expect(keychain.reads).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByTestId("phone-try")).toBeNull();
    expect(screen.queryByRole("heading", { name: m.scanTitle })).toBeNull();
  });

  it("is practice only when built with no API, with nothing to leave it for", async () => {
    const { keychain } = show({ apiOrigin: undefined });
    expect(await screen.findByTestId("phone-practice-only")).toBeTruthy();
    expect(await screen.findByText(m.practice)).toBeTruthy();
    expect(screen.queryByTestId("phone-leave-practice")).toBeNull();
    expect(keychain.reads).toBe(0);
  });

  it("says the Macs stay locked when Face ID was closed, and asks again on Unlock", async () => {
    const keychain = memoryKeychain(JSON.stringify(ONE_MAC));
    keychain.refuse = "cancelled";
    show({ keychain });
    const locked = await screen.findByTestId("phone-locked");
    expect(within(locked).getByRole("alert").textContent).toBe(w.vaultCancelled);
    expect(keychain.reads).toBe(1);
    fireEvent.click(within(locked).getByRole("button", { name: w.unlock }));
    // The pages read the vault again (the list, then the chosen Mac); on a phone only the first read asks for Face ID.
    await vi.waitFor(() => expect(keychain.reads).toBeGreaterThan(1));
    await vi.waitFor(() => expect(screen.queryByTestId("phone-locked")).toBeNull());
    expect(screen.queryByTestId("phone-try")).toBeNull();
  });

  it("says to unlock the phone first when it was locked", async () => {
    const keychain = memoryKeychain(JSON.stringify(ONE_MAC));
    keychain.refuse = "locked";
    show({ keychain });
    expect(within(await screen.findByTestId("phone-locked")).getByRole("alert").textContent).toBe(w.vaultLocked);
  });

  it("speaks of this phone and the app where the web app speaks of a browser, a tab or a reload", () => {
    for (const key of ["revokeDevice", "revokeBody", "revokeEverywhere", "revokeEverywhereBody", "notSeen", "loadFailed", "noScanner", "forgetBody", "practice"] as const) {
      expect(m[key]).not.toMatch(/browser|this tab|reload/i);
    }
    expect(m.revokeEverywhereAsked(2, 1)).toBe("Asked 2 machines to remove this phone. 1 machine was not connected and still lists it.");
    expect(m.failed.no_passkeys).toMatch(/Safari/);
  });

  it("shows an explicit unsupported-route notice for deferred deep links without activating them or exposing tokens (#1127)", async () => {
    show({ initialRoute: "manut://approval/req-1?token=secret-999" });
    const notice = await screen.findByTestId("phone-unsupported-route");
    expect(notice.textContent).not.toContain("secret-999");
    expect(notice.textContent).toMatch(/isn't supported|not supported|isn't available|not available/i);
    // Dismissing returns cleanly to the normal pairing / app screen with no side effect.
    fireEvent.click(within(notice).getByRole("button", { name: f["phone.home"] }));
    await vi.waitFor(() => expect(screen.queryByTestId("phone-unsupported-route")).toBeNull());
    expect(dialled).toEqual([]);
  });
});

describe("signing in to Manut AI's cloud", () => {
  const SECRET = "mat1.never-on-the-page";

  /** A stand-in plugin: the API's answers by route, a jar the plugin keeps, and every command heard. */
  function stand() {
    const jar = { signedIn: false };
    const heard: string[] = [];
    const api = phoneApi(async (command, args) => {
      heard.push(`${command} ${String(args?.path ?? "")}`.trim());
      if (command.endsWith("signed_in")) return { signedIn: jar.signedIn };
      if (command.endsWith("clear")) {
        jar.signedIn = false;
        return undefined;
      }
      switch (args?.path) {
        case "/v1/auth/email/code":
          return { status: 200, body: JSON.stringify({ sent: true, expiresIn: 600, resendIn: 60 }) };
        case "/v1/web/sign-in":
          jar.signedIn = true;
          return { status: 200, body: JSON.stringify({ signedIn: true, accessToken: SECRET }) };
        case "/v1/web/shops":
          return { status: 200, body: JSON.stringify({ shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o", ready: true, token: SECRET }] }) };
        case "/v1/web/sign-out":
          return { status: 200, body: JSON.stringify({ signedOut: true, shopsEnded: 1 }) };
        default:
          return { error: "failed" };
      }
    });
    return { api, jar, heard };
  }

  it("is offered on the pairing screen beside Try without a Mac, and signs in, lists the workspaces and signs out", async () => {
    const { api, jar, heard } = stand();
    const { view } = show({ api });
    const card = await screen.findByTestId("cloud-account");
    expect(await screen.findByTestId("phone-try")).toBeTruthy();
    expect(screen.getByRole("heading", { name: m.scanTitle })).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: cloudEn.start }));
    fireEvent.change(within(card).getByLabelText(cloudEn.emailLabel), { target: { value: "fon@example.com" } });
    fireEvent.click(within(card).getByRole("button", { name: cloudEn.sendCode }));
    fireEvent.change(await within(card).findByLabelText(cloudEn.codeLabel), { target: { value: "123456" } });
    // Signed in with a workspace and no Mac, the phone opens on the Manut tab (items 341e, 342c); this stand-in answers
    // none of the workspace's reads, so the tab says it could not read it, with Try again, rather than showing nothing.
    expect(await screen.findByTestId("companion-thread")).toBeTruthy();
    expect(await screen.findByTestId("companion-problem")).toBeTruthy();
    expect(screen.getByTestId("companion-retry")).toBeTruthy();
    expect(jar.signedIn).toBe(true);
    // The account card is on More, under Your Mac, with the workspace.
    fireEvent.click(screen.getByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByRole("button", { name: f["phone.yourMac"] }));
    const signedIn = await screen.findByTestId("cloud-account");
    expect(await within(signedIn).findByText("Northlight Studio")).toBeTruthy();
    // Neither the token an answer carried, nor the used code, is anywhere on the page.
    expect(view.container.innerHTML).not.toContain(SECRET);
    expect(view.container.innerHTML).not.toContain("123456");
    fireEvent.click(within(signedIn).getByRole("button", { name: cloudEn.signOut }));
    // Signed out with no Mac, the pairing screen is back, with the card offering to sign in.
    expect(await screen.findByTestId("phone-try")).toBeTruthy();
    expect(await within(await screen.findByTestId("cloud-account")).findByRole("button", { name: cloudEn.start })).toBeTruthy();
    expect(jar.signedIn).toBe(false);
    expect(heard.slice(-2)).toEqual(["plugin:manut-api|request /v1/web/sign-out", "plugin:manut-api|clear"]);
    // Pairing and practice are still there, as before.
    expect(dialled).toEqual([]);
  });

  it("is not offered in practice, nor in a build with no API", async () => {
    const { api, heard } = stand();
    const { view } = show({ api });
    await screen.findByTestId("cloud-account");
    fireEvent.click(within(await screen.findByTestId("phone-try")).getByRole("button", { name: w.tryWithoutMac }));
    expect(await screen.findByText(m.practice)).toBeTruthy();
    expect(screen.queryByTestId("cloud-account")).toBeNull();
    view.unmount();
    heard.length = 0;
    show({ apiOrigin: undefined, api });
    expect(await screen.findByTestId("phone-practice-only")).toBeTruthy();
    expect(screen.queryByTestId("cloud-account")).toBeNull();
    expect(heard).toEqual([]);
  });
});

describe("the iPad", () => {
  it("keeps the phone's one column where the web app puts the Macs beside a Mac's page", () => {
    // The web app's two columns, from 800 pixels up, which an iPad is.
    expect(machinesCss).toMatch(/@media\(min-width:800px\)\{\.machines-layout\{display:grid/);
    expect(frameCss).toMatch(/\.pf \.machines-layout \{\s*display: flex;\s*flex-direction: column;/);
    expect(frameCss).toMatch(/\.pf \.machines-list \{\s*position: static;/);
  });
});
