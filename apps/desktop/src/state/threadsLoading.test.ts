// The sidebar's quiet "loading your chats" bars (item 323, CodeRabbit on #473) stand in for the team's chats only while the start, or a
// switch of shop, is reading the members' lists. A list that is absent says nothing about whether it is still coming: an offline
// member's is never asked for, and a read that failed is not coming back, so neither may hold the bars up when no chat is there (the
// sidebar then said "Loading your chats" for good, with aria-busy on, instead of "No chats yet").
import { expect, it } from "vitest";
import { createStore, type BridgeLike } from "./store";

const settle = () => new Promise((r) => setTimeout(r, 30));

/** A promise held until `release`: a read that is still on its way. */
function gate() {
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  return { open, release };
}

interface Member {
  name: string;
  status: "online" | "offline";
}

interface Script {
  /** `thread.list` for a member: its lists, or a throw for a read that fails. */
  list: (bot: string) => unknown;
  /** `chat.open` for a member, which the first member's start waits for. */
  chat?: (bot: string) => unknown;
  /** `bots.list`, the nth time it is asked (1 is the start's). */
  bots?: (nth: number) => unknown;
}

function fixture(team: Member[], script: Script) {
  const asked: string[] = [];
  let shop = "a";
  let botsAsked = 0;
  const bridge: BridgeLike = {
    connect: async () => {},
    onAny: () => () => {},
    onStatus: () => () => {},
    request: (async (op: string, p: { bot?: string; shop?: string }) => {
      if (op === "hello") return { bridge: "mock", version: "test", hermes: { home: "/scratch" } };
      if (op === "bots.list") {
        const gone = await script.bots?.(++botsAsked);
        if (gone) return gone;
        return { bots: team.map((m, i) => ({ name: m.name, display_name: m.name, is_default: i === 0, model: "m", provider: "p", description: "", status: m.status, running: false })) };
      }
      if (op === "chat.open") {
        await script.chat?.(p.bot!);
        return { session_id: `s-${p.bot}`, messages: [], running: false, model: "m", provider: "p", reasoning: "high" };
      }
      if (op === "elsewhere.list") return { sessions: [] };
      if (op === "routines.list") return { routines: [] };
      if (op === "automations.list") return { automations: [] };
      if (op === "thread.list") {
        asked.push(p.bot!);
        return await script.list(p.bot!);
      }
      if (op === "models.options") return { providers: [], current: { model: "m", provider: "p", reasoning: "high" }, reasoning_levels: [] };
      if (op === "shops.list") return { shops: [{ id: "a", name: "A", owner: "Fon", role: "owner" }, { id: "b", name: "B", owner: "Fon", role: "owner" }], current: shop, left: [] };
      if (op === "shops.switch") {
        shop = p.shop!;
        return {};
      }
      return {};
    }) as BridgeLike["request"],
  };
  return { store: createStore(bridge, { firstRoster: "all" }), asked };
}

const TEAM: Member[] = [
  { name: "kami", status: "online" },
  { name: "friren", status: "offline" },
  { name: "mika", status: "online" },
];

it("starts down, is up while the start reads the members' lists, and is down once they were read, an offline member's never asked for", async () => {
  const mika = gate();
  const f = fixture(TEAM, { list: async (bot) => (bot === "mika" ? (await mika.open, { threads: [] }) : { threads: [] }) });
  expect(f.store.getState().threadsLoading).toBe(false);
  const started = f.store.actions.init();
  await settle();
  // Kami's list is here and Mika's is on its way
  expect(f.store.getState().threads.kami).toEqual([]);
  expect(f.store.getState().threads.mika).toBeUndefined();
  expect(f.store.getState().threadsLoading).toBe(true);
  mika.release();
  await started;
  await settle();
  expect(f.store.getState().threads.mika).toEqual([]);
  // Friren is offline: nothing asked for its list, and its absence says nothing of loading
  expect(f.store.getState().threads.friren).toBeUndefined();
  expect(f.asked).toEqual(["kami", "mika"]);
  expect(f.store.getState().threadsLoading).toBe(false);
});

it("stays up between the first member's list and the others' reads, so the bars do not give way to 'No chats yet' and come back", async () => {
  const chat = gate();
  const f = fixture(TEAM, { list: () => ({ threads: [] }), chat: async (bot) => bot === "kami" && (await chat.open) });
  const started = f.store.actions.init();
  await settle();
  // Kami's list is read, its chat is not, and the others are only asked once it is
  expect(f.store.getState().threads.kami).toEqual([]);
  expect(f.asked).toEqual(["kami"]);
  expect(f.store.getState().threadsLoading).toBe(true);
  chat.release();
  await started;
  expect(f.store.getState().threadsLoading).toBe(false);
});

it("is down once every read ended though one failed: a list that did not come is not coming", async () => {
  const f = fixture(TEAM, {
    list: (bot) => {
      if (bot === "mika") throw new Error("thread.list is not known here");
      return { threads: [] };
    },
  });
  await f.store.actions.init();
  await settle();
  expect(f.asked).toEqual(["kami", "mika"]);
  expect(f.store.getState().threads.mika).toBeUndefined();
  expect(f.store.getState().threadsLoading).toBe(false);
});

it("is down when the first member's own read fails and no other member is read", async () => {
  const f = fixture([{ name: "kami", status: "online" }], {
    list: () => {
      throw new Error("offline");
    },
  });
  await f.store.actions.init();
  await settle();
  expect(f.store.getState().threads.kami).toBeUndefined();
  expect(f.store.getState().threadsLoading).toBe(false);
});

it("is down for a team with nobody to read, and when the start cannot read the team at all", async () => {
  const none = fixture([], { list: () => ({ threads: [] }) });
  await none.store.actions.init();
  expect(none.store.getState().threadsLoading).toBe(false);
  const refused = fixture(TEAM, {
    list: () => ({ threads: [] }),
    bots: () => {
      throw new Error("the bridge refused");
    },
  });
  await refused.store.actions.init();
  expect(refused.store.getState().threadsLoading).toBe(false);
});

it("goes up again as a switch of shop drops the lists, and down once they are read again", async () => {
  const hold = gate();
  let held = false;
  const f = fixture(TEAM, { list: async () => (held ? (await hold.open, { threads: [] }) : { threads: [] }) });
  await f.store.actions.init();
  await settle();
  expect(f.store.getState().threadsLoading).toBe(false);
  held = true;
  const switching = f.store.actions.switchShop("b");
  await settle();
  // the new shop's lists are not read yet: the old shop's went with it
  expect(f.store.getState().threads).toEqual({});
  expect(f.store.getState().threadsLoading).toBe(true);
  hold.release();
  await switching;
  await settle();
  expect(f.store.getState().threads.kami).toEqual([]);
  expect(f.store.getState().threadsLoading).toBe(false);
});

it("is down after a switch of shop whose team cannot be read", async () => {
  const f = fixture(TEAM, {
    list: () => ({ threads: [] }),
    // the start's own read of the team goes through; the switch's fails
    bots: (nth) => {
      if (nth > 1) throw new Error("the bridge dropped");
      return undefined;
    },
  });
  await f.store.actions.init();
  await settle();
  await f.store.actions.switchShop("b");
  await settle();
  expect(f.store.getState().threads).toEqual({});
  expect(f.store.getState().threadsLoading).toBe(false);
});
