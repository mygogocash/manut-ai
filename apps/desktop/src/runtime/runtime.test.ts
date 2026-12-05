// Which runtime the app picks: the in-process one (Practice) unless this computer chose Connected in Settings ›
// Developer, or a WebSocket URL was configured on purpose.
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeClient } from "../lib/bridge";
import { ALL_CAPABILITIES, NO_CAPABILITIES } from "./adapter";
import { HTTP_CAPABILITIES, HttpRuntime, sharedHttpHost } from "./http";
import { answersOnSend, can, createRuntime, forgetStartedRuntime, runtimeCapabilities, runtimeKind, startedRuntime, teamKey, teamLasts } from "./index";
import { MockRuntime } from "./mock";
import { MADE_SHOP, OWN_SHOP } from "./mock/shops";
import { RUNTIME_KEY } from "./setting";

const win = globalThis as unknown as { window?: Record<string, unknown> };
const CONNECTED = { mode: "connected", origin: "https://dev.manut.xyz" } as const;

afterEach(() => {
  delete win.window;
  vi.unstubAllGlobals();
  forgetStartedRuntime();
});

describe("the runtime this computer chose", () => {
  it("is the connected runtime for Connected, one host per origin, dialling nothing until connect", () => {
    expect(runtimeKind(CONNECTED)).toBe("http");
    const a = createRuntime(CONNECTED);
    const b = createRuntime(CONNECTED);
    expect(a).toBeInstanceOf(HttpRuntime);
    expect(a).not.toBe(b);
    expect(a.kind).toBe("http");
    expect(a.status).toBe("closed");
    expect(sharedHttpHost(CONNECTED.origin)).toBe(sharedHttpHost(CONNECTED.origin));
    expect(runtimeCapabilities(CONNECTED)).toEqual(HTTP_CAPABILITIES);
  });

  it("says only Connected answers a message before the message's request ends, so only its chats show a member writing while one is on its way", () => {
    expect(answersOnSend(CONNECTED)).toBe(true);
    // the demo, and a runtime on this computer, take a message at once: their turns say when a member works
    expect(answersOnSend()).toBe(false);
    win.window = { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:5308/?token=e2e" };
    expect(answersOnSend()).toBe(false);
  });

  it("shows the shop's schedules when connected, and none of the groups only a runtime on this computer has", () => {
    // nor renaming a member, which Connected does not do yet (its bots.rename says not yet)
    expect(HTTP_CAPABILITIES).toEqual({ elsewhere: false, automations: true, plugins: false, restart: false, accounts: false, models: false, rename: false });
  });

  it("is still the WebSocket adapter when the page names a URL (the e2e suite), whatever was chosen", () => {
    win.window = { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:5308/?token=e2e" };
    expect(runtimeKind(CONNECTED)).toBe("websocket");
    expect(createRuntime(CONNECTED)).toBeInstanceOf(BridgeClient);
  });

  it("names the team the app shows by the runtime it started with and the shop being viewed, so what is kept by member stays with its team", () => {
    // Practice, a runtime on this computer and every connected shop each have a Nam: each team is its own
    expect(teamKey(null)).toBe("practice");
    expect(teamKey(null, CONNECTED)).toBe("https://dev.manut.xyz");
    expect(teamKey("s1", CONNECTED)).toBe("https://dev.manut.xyz s1");
    expect(teamKey("s2", CONNECTED)).not.toBe(teamKey("s1", CONNECTED));
    // the same shop id on another origin is another shop
    expect(teamKey("s1", { mode: "connected", origin: "https://manut.xyz" })).not.toBe(teamKey("s1", CONNECTED));
    win.window = { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:5308/?token=e2e" };
    expect(teamKey(null, CONNECTED)).toBe("local");
  });

  it("keeps what is kept for a shop made in Practice for the run only, since Practice numbers its made shops from 1 again at every start", () => {
    expect(teamLasts(teamKey(null))).toBe(true);
    expect(teamLasts(teamKey(OWN_SHOP))).toBe(true);
    expect(teamLasts(teamKey(`${MADE_SHOP}1`))).toBe(false);
    // a connected shop lasts, whatever its id
    expect(teamLasts(teamKey(`${MADE_SHOP}1`, CONNECTED))).toBe(true);
    expect(teamLasts(teamKey("s1", CONNECTED))).toBe(true);
  });

  it("reads the choice once: one saved later waits for the next start, as the store keeps the runtime it was built with", () => {
    const saved = new Map<string, string>([[RUNTIME_KEY, JSON.stringify(CONNECTED)]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) });
    expect(startedRuntime()).toEqual(CONNECTED);
    expect(runtimeKind()).toBe("http");
    expect(can("automations")).toBe(true);
    saved.set(RUNTIME_KEY, JSON.stringify({ mode: "practice" }));
    expect(runtimeKind()).toBe("http");
    forgetStartedRuntime();
    expect(runtimeKind()).toBe("mock");
  });
});

describe("createRuntime", () => {
  it("is the in-process runtime by default, in a browser and inside the desktop shell alike", () => {
    expect(runtimeKind()).toBe("mock");
    expect(createRuntime()).toBeInstanceOf(MockRuntime);
    win.window = { __TAURI_INTERNALS__: {} };
    expect(runtimeKind()).toBe("mock");
    expect(createRuntime()).toBeInstanceOf(MockRuntime);
  });

  it("hands each caller its own client", () => {
    expect(createRuntime()).not.toBe(createRuntime());
  });

  it("is the WebSocket adapter only when the page names a URL (the e2e suite's stand-in)", () => {
    win.window = { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:5308/?token=e2e" };
    expect(runtimeKind()).toBe("websocket");
    const rt = createRuntime();
    expect(rt).toBeInstanceOf(BridgeClient);
    expect(rt.kind).toBe("websocket");
    expect(rt.status).toBe("closed"); // nothing is dialled until connect()
  });

  it("hides the feature groups the in-process runtime does not have, and shows them for a full runtime", () => {
    expect(runtimeCapabilities()).toEqual({ ...NO_CAPABILITIES, models: true, rename: true });
    for (const f of ["elsewhere", "automations", "plugins", "restart", "accounts"] as const) expect(can(f), f).toBe(false);
    // the demo names models for its members, so its chat box has the model menu, and it renames them
    expect(can("models")).toBe(true);
    expect(can("rename")).toBe(true);
    win.window = { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:1/?token=x" };
    expect(runtimeCapabilities()).toEqual(ALL_CAPABILITIES);
    expect(can("plugins")).toBe(true);
  });
});
