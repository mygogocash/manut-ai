// Which runtime the app picks: the in-process one (Practice) unless this computer chose Connected in Settings ›
// Developer, or a WebSocket URL was configured on purpose.
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeClient } from "../lib/bridge";
import type { ThreadOps } from "../threads/types";
import { ALL_CAPABILITIES, MOCK_CAPABILITIES, NO_CAPABILITIES } from "./adapter";
import { HTTP_CAPABILITIES, HttpRuntime, sharedHttpHost } from "./http";
import { answersOnSend, can, createRuntime, forgetStartedRuntime, PracticeRuntime, runtimeCapabilities, runtimeKind, startedRuntime, teamKey, teamLasts } from "./index";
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
    // and it renames a member, since the API keeps a name (item 238h); a message goes to Manut alone (http/chat.test.ts holds it to that),
    // who may give what a person asks for to a member of the team (item 383c3c); a message in any chat with him may carry a file (item 383c4a)
    expect(HTTP_CAPABILITIES).toEqual({ elsewhere: false, automations: true, plugins: false, restart: false, accounts: false, models: false, rename: true, memberChats: false, chatJobs: true, threadFiles: true });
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
    const browserRt = createRuntime();
    expect(browserRt).toBeInstanceOf(PracticeRuntime);
    expect(browserRt.kind).toBe("mock");
    expect(browserRt.capabilities).toEqual(MOCK_CAPABILITIES);
    win.window = { __TAURI_INTERNALS__: {} };
    expect(runtimeKind()).toBe("mock");
    const tauriRt = createRuntime();
    expect(tauriRt).toBeInstanceOf(PracticeRuntime);
    expect(tauriRt.kind).toBe("mock");
  });

  it("hands each caller its own client", () => {
    expect(createRuntime()).not.toBe(createRuntime());
  });

  it("lazily connects PracticeRuntime, forwards events registered before connect, cancels on close, and reconnects cleanly", async () => {
    const rt = createRuntime();
    const statuses: string[] = [];
    const named: string[] = [];
    const seen: string[] = [];
    const offStatus = rt.onStatus((s) => statuses.push(s));
    const offNamed = rt.on("bots.update", (ev) => named.push(ev.bot));
    const offAny = rt.onAny((ev) => seen.push(ev.event));
    // Requests before connect fail closed with disconnected.
    await expect(rt.request("bots.list", {})).rejects.toMatchObject({ code: "disconnected" });

    // Closing while connecting cancels that connect attempt cleanly.
    const aborted = rt.connect();
    rt.close();
    await expect(aborted).rejects.toMatchObject({ code: "disconnected" });
    expect(rt.status).toBe("closed");

    // Reconnecting loads Practice mode and forwards both named and catch-all events registered before connect.
    await rt.connect();
    expect(rt.status).toBe("open");
    const { bots } = await rt.request("bots.list", {});
    expect(bots.length).toBeGreaterThan(0);
    const original = bots.find((b) => b.name === "nam")?.display_name ?? "";
    await rt.request("bots.rename", { bot: "nam", name: "Nam Renamed" });
    expect(named).toContain("nam");
    expect(seen).toContain("bots.update");

    // Unsubscribing stops further event delivery to both handlers while restoring the shared mock state.
    const namedBefore = named.length;
    const seenBefore = seen.length;
    offNamed();
    offAny();
    await rt.request("bots.rename", { bot: "nam", name: original });
    expect(named).toHaveLength(namedBefore);
    expect(seen).toHaveLength(seenBefore);

    offStatus();
    rt.close();
    expect(rt.status).toBe("closed");
    expect(statuses).toContain("connecting");
    expect(statuses).toContain("open");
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
    expect(runtimeCapabilities()).toEqual({ ...NO_CAPABILITIES, models: true, rename: true, memberChats: true, threadFiles: true });
    for (const f of ["elsewhere", "automations", "plugins", "restart", "accounts"] as const) expect(can(f), f).toBe(false);
    // the demo names models for its members, so its chat box has the model menu, and it renames them
    expect(can("models")).toBe(true);
    expect(can("rename")).toBe(true);
    expect(can("memberChats")).toBe(true);
    // a file goes with a message of any of its chats, since what the message carries is a line about the file (item 383c4a)
    expect(can("threadFiles")).toBe(true);
    // the demo starts no work from what is typed to it, and neither does a gateway: only the connected API has that (item 383c3c)
    expect(can("chatJobs")).toBe(false);
    win.window = { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:1/?token=x" };
    expect(runtimeCapabilities()).toEqual(ALL_CAPABILITIES);
    expect(can("plugins")).toBe(true);
    expect(can("memberChats")).toBe(true);
    expect(can("chatJobs")).toBe(false);
    // a gateway's `chat.attach` names no chat: a file picked in a chat of its own would go with the main chat's next message (item 383c4a)
    expect(can("threadFiles")).toBe(false);
  });

  it("takes a message for any member in Practice, as it says it does, so Home's box may name one", async () => {
    const rt = createRuntime();
    await rt.connect();
    // the calls about threads are typed apart from the others (threads/types.ts), as the store makes them
    const make = rt.request.bind(rt) as unknown as (op: "thread.create", p: ThreadOps["thread.create"]["params"]) => Promise<ThreadOps["thread.create"]["result"]>;
    for (const bot of ["nam", "pim", "ton", "kit"]) {
      const { thread } = await make("thread.create", { bot, key: `ask-${bot}` });
      expect(await rt.request("chat.send", { bot, session: thread, text: "Hello" }), bot).toEqual({ input_id: expect.any(String) });
    }
    rt.close();
  });
});
