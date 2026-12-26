// One vocabulary and plain errors (item 308, docs/decisions/308-one-vocabulary.md). A person who already uses ChatGPT
// for work meets four everyday nouns: chat, team member, job and Manut. This scans the English dictionary of every
// everyday area for the words those four replaced, and for the words of the machinery behind an error, so a later
// string cannot bring them back. The developer areas (Code, terminals, Settings > Developer, Under the hood) keep their
// exact words and are not in the list.
import { describe, expect, it } from "vitest";
import { en } from "./en";

/** The key prefixes whose English is said to everyone. A prefix that is not here is a developer area or not yet swept. */
const EVERYDAY = [
  "ab", "ask", "auto", "box", "card", "chat", "cmp", "conn", "hchat", "history", "id", "look", "member", "mode", "nav", "news", "outpost", "outposts", "pn", "reach", "row",
  "rt", "set", "side", "signin", "sounds", "thread", "tl", "update", "vault", "watch",
];

/** Keys inside an everyday area that name something a developer reads, with the reason each stays as it is. */
const DEVELOPER_KEYS: Record<string, string> = {
  "nav.sessions": "the sidebar's coding sessions list, a Code word",
  "nav.terminals": "the terminals dock, a Code word",
  "set.runtime": "Settings > Developer's runtime page",
  "set.agents": "Settings > Agents, the coding agents the person added",
  "set.testBridge": "Settings > Developer's demo runtime",
  "box.modelsLater": "names a coding agent the person chose on Code",
  "box.noModels": "names a coding agent the person chose on Code",
  "box.buddyFoot": "names the coding agent's own settings",
  "box.followHint": "Settings > Developer's follow-up modes",
  "box.keys.noSteer": "a coding agent's queue",
  "reach.open.note": "the Kit lane card on a coding chat names that chat's agent and its Ask mode",
  "reach.refusal.notRunning": "the Kit lane card: a coding chat's agent must be running",
  "reach.refusal.agent": "the Kit lane card: a coding agent that will not start",
};

/** Keys that still say a retired word because another branch in the merge queue rewrites them (item 300 and its
 *  parts, 305): the scan skips them so the merges stay clean, and each leaves this list once that item lands. */
const WAITING_FOR_OTHER_ITEMS: string[] = [];

/** The words the four nouns replaced, conversation among them. `./thread` is the typed command's own name and is kept. */
const RETIRED_NOUNS = /\b(bots?|threads?|teammates?|agents?|conversations?)\b/i;

/** The machinery behind an error: a person is told what happened and what to do, never which part broke. */
const MACHINERY = /\b(gateways?|runtimes?|vaults?|outposts?|operators?|hosts?|tokens?|sessions?)\b/i;

/** What a person reads: the value without its {placeholders}, which stand for names and numbers, and without the
 *  typed `./thread` command. */
const words = (value: string) => value.replace(/\{[A-Za-z0-9_]+\}/g, "").replaceAll("./thread", "");

const everyday = Object.entries(en).filter(([key]) => EVERYDAY.includes(key.split(".")[0]) && !(key in DEVELOPER_KEYS) && !WAITING_FOR_OTHER_ITEMS.includes(key));

describe("the everyday English words (item 308)", () => {
  it("scans something: every area in the list has keys", () => {
    for (const area of EVERYDAY) expect(everyday.filter(([k]) => k.split(".")[0] === area).length, area).toBeGreaterThan(0);
  });

  it("does not say bot, thread, teammate or agent where the table says team member and chat", () => {
    const hits = everyday.filter(([, v]) => RETIRED_NOUNS.test(words(v))).map(([k, v]) => `${k}: ${v}`);
    expect(hits).toEqual([]);
  });

  it("does not name the machinery in an error or a status line", () => {
    const hits = everyday.filter(([, v]) => MACHINERY.test(words(v))).map(([k, v]) => `${k}: ${v}`);
    expect(hits).toEqual([]);
  });

  it("keeps every developer exemption pointing at a real key", () => {
    for (const key of Object.keys(DEVELOPER_KEYS)) expect(key in en, key).toBe(true);
  });

  it("tells Manut's and a team member's offline state as what happened, then what to do", () => {
    expect(en["ask.offline"]).toBe("{bot} can't be reached. Check your internet, then try again.");
    expect(en["mode.offline"]).toBe("Offline. Check your internet, then try again.");
    expect(en["mode.signedOut"]).toContain("Sign in again");
    expect(en["mode.open"]).toBe("Connection settings");
  });
});

describe("the everyday words in the other languages", () => {
  it("carries the same replaced key in all five dictionaries", async () => {
    const { DICT } = await import("./index");
    for (const key of ["nav.addBot", "ask.offline", "thread.new", "thread.kind.chat", "mode.open", "outpost.title", "outposts.title", "vault.title", "vault.add.save"] as const) {
      for (const l of ["th", "ja", "ko", "zh"] as const) expect(DICT[l][key], `${l} ${key}`).not.toBe(en[key]);
    }
  });
});

describe("the retired words in th, ja, ko and zh", () => {
  // bot, thread, teammate and conversation in each language's own words (the Chinese had three words for thread).
  const RETIRED = { th: /บอต|บอท|เธรด/, ja: /ボット|スレッド|会話/, ko: /봇|스레드|대화/, zh: /机器人|线程|消息列|话题|队友|对话/ } as const;
  // outpost, vault and operator in each language's own words (item 308d). Korean 보관함 means Archive in history/row,
  // so conn.* checks 보관함 separately below without flagging Archive.
  const RETIRED_MACHINERY = {
    th: /เอาต์โพสต์|ห้องนิรภัย|โอเปอเรเตอร์/,
    ja: /アウトポスト|保管庫|オペレーター/,
    ko: /아웃포스트|금고|운영자/,
    zh: /前哨|保险库|保管库|运营人员|运营者/,
  } as const;

  it("are gone from every everyday key", async () => {
    const { DICT } = await import("./index");
    for (const l of ["th", "ja", "ko", "zh"] as const) {
      const hits = everyday.filter(([key]) => RETIRED[l].test(DICT[l][key as keyof (typeof DICT)[typeof l]] ?? "")).map(([key]) => `${l} ${key}`);
      expect(hits).toEqual([]);
    }
  });

  it("do not say outpost, vault or operator in any everyday key (item 308d)", async () => {
    const { DICT } = await import("./index");
    for (const l of ["th", "ja", "ko", "zh"] as const) {
      const hits = everyday
        .filter(([key]) => RETIRED_MACHINERY[l].test(DICT[l][key as keyof (typeof DICT)[typeof l]] ?? ""))
        .map(([key]) => `${l} ${key}`);
      expect(hits).toEqual([]);
    }
    const koConnVaultWord = Object.entries(DICT.ko)
      .filter(([key, value]) => (key.startsWith("conn.") || key.startsWith("vault.") || key.startsWith("outpost.") || key.startsWith("outposts.")) && value.includes("보관함"))
      .map(([key]) => key);
    expect(koConnVaultWord).toEqual([]);
  });
});

describe("the card, Home and a member's page in every language (item 380a)", () => {
  // The scans above read "agent" in English alone, and the Chinese word for a coding session (会话) is not one they look for, so what
  // this item changed is held here in each language.
  const AGENT = { en: /\bagents?\b/i, th: /เอเจนต์/, ja: /エージェント/, ko: /에이전트/, zh: /代理|智能体/ } as const;

  it("say whose words an ask is in, and that an answer did not arrive, without the word agent", async () => {
    const { DICT } = await import("./index");
    for (const l of ["en", "th", "ja", "ko", "zh"] as const) {
      for (const key of ["card.askedAs", "card.notDelivered"] as const) expect(DICT[l][key], `${l} ${key}`).not.toMatch(AGENT[l]);
    }
  });

  it("call a chat by the app's word for a chat in Chinese, never by its word for a coding session", async () => {
    const { DICT } = await import("./index");
    const hits = Object.entries(DICT.zh).filter(([key, value]) => /^(card|hchat|member)\./.test(key) && value.includes("会话")).map(([key]) => key);
    expect(hits).toEqual([]);
  });
});

describe("Library, the page of what the team made (item 381b)", () => {
  it("is called by its own name in every sentence that sends a person there, in each language, and never by the names it had", async () => {
    const { DICT } = await import("./index");
    const sentences = Object.entries(DICT.en).filter(([, v]) => /\bLibrary\b/.test(v)).map(([k]) => k as keyof typeof DICT.en);
    // the menu's row, Settings' page, the published links, shared chats and skills, a post kept for later
    for (const key of ["menu.artifacts", "set.artifacts", "ashare.yes", "shr.off", "skl.in.off", "made.promo.boundary"] as const) expect(sentences, key).toContain(key);
    for (const l of ["en", "th", "ja", "ko", "zh"] as const) {
      // "Made by" and "Made {name}" are English sentences of their own; the page is the word after "in"
      const old = l === "en" ? /\bArtifacts?\b|\bin Made\b/ : /\b(Artifacts?|Made)\b/;
      expect(Object.entries(DICT[l]).filter(([, v]) => old.test(v)).map(([k]) => k), l).toEqual([]);
      for (const key of sentences) expect(DICT[l][key], `${l} ${key}`).toContain(DICT[l]["menu.artifacts"]);
    }
  });
});

describe("review fixes on the other languages (item 308)", () => {
  it("writes Korean particles that agree with chat, work computer, and saved sign-in", async () => {
    const { DICT } = await import("./index");
    const badChat = Object.entries(DICT.ko).filter(([, v]) => /채팅(로|가|를|예요)/.test(v)).map(([k]) => k);
    const badComputer = Object.entries(DICT.ko).filter(([, v]) => /작업용 컴퓨터(이|을|으로|은|이에요)/.test(v)).map(([k]) => k);
    const badSignIn = Object.entries(DICT.ko).filter(([, v]) => /저장된 로그인(가|를|로|는|예요)/.test(v)).map(([k]) => k);
    expect([...badChat, ...badComputer, ...badSignIn]).toEqual([]);
  });

  it("translates the permanent-deletion warning and gives watch errors a next step in every language", async () => {
    const { DICT } = await import("./index");
    for (const l of ["th", "ja", "ko", "zh"] as const) expect(DICT[l]["thread.chatRemoveBody"], l).not.toBe(en["thread.chatRemoveBody"]);
    expect(en["watch.why.scope"]).toContain("Ask the team member");
    expect(en["watch.why.noToken"]).toContain("Ask the team member");
    for (const l of ["th", "ja", "ko", "zh"] as const) {
      for (const k of ["watch.why.scope", "watch.why.noToken"] as const) expect(DICT[l][k].length, `${l} ${k}`).toBeGreaterThan(DICT[l][k].split(/[。.]/)[0].length + 3);
    }
  });
});

describe("the Start chat button in the other languages (item 308c review)", () => {
  it("is translated in th, ja, ko and zh, and each cost line names the button by the same words", async () => {
    const { DICT } = await import("./index");
    for (const l of ["th", "ja", "ko", "zh"] as const) {
      const button = DICT[l]["reach.buddy.open.yesBtn"];
      expect(button, l).not.toBe(en["reach.buddy.open.yesBtn"]);
      expect(DICT[l]["reach.buddy.open.cost"], l).toContain(button);
    }
  });
});
