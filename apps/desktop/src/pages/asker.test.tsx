// Who an ask is from: one name and one face, whichever page shows it and whichever chat it was asked in.
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { getStore, setChatRoute, type AppState, type Ask } from "../state/store";
import { askedBy, askedIn, askerFace } from "./asker";

const store = getStore();
const s = (): AppState => store.getState();
const ask = (bot: string, item: object = {}): Ask => ({ bot, ts: 1, item: { kind: "approval", id: "a1", ts: 1, request_id: "a1", title: "Reply", command: "", choices: [], ...item } }) as unknown as Ask;
const route = (key: string, label: string | null) =>
  setChatRoute(key, label === null ? null : { send: async () => {}, interrupt: async () => {}, approve: async () => {}, clarify: async () => {}, label, open: () => {} });
const THREAD = "fold:nam:t1";
const LANE = "agent:s1";

beforeEach(async () => {
  setLang("en");
  await store.actions.init();
  route(THREAD, "Nam · Reply to Mali");
  route(LANE, "web-app · Claude Code");
});
afterEach(() => {
  route(THREAD, null);
  route(LANE, null);
});

describe("the name of who asks", () => {
  it("is the member's, whichever chat of theirs it was asked in, and where it was asked where that is told", () => {
    expect([askedBy(s(), ask("nam")), askedIn(s(), ask("nam"))]).toEqual(["Nam", "Nam"]);
    expect([askedBy(s(), ask(THREAD)), askedIn(s(), ask(THREAD))]).toEqual(["Nam", "Nam · Reply to Mali"]);
  });

  it("is the folder and the agent for a coding chat, which is no member's", () => {
    expect([askedBy(s(), ask(LANE)), askedIn(s(), ask(LANE))]).toEqual(["web-app · Claude Code", "web-app · Claude Code"]);
  });

  it("is what the ask itself says, for one raised in Manut's chat, with a key in it masked and a hidden character shown", () => {
    for (const who of [askedBy, askedIn]) {
      expect(who(s(), ask("buddy", { member: "Pim", memberId: "pim" }))).toBe("Pim");
      expect(who(s(), ask("buddy", { member: "password=hunter2\u200b" }))).toBe("password=••••");
      expect(who(s(), ask("buddy", { member: "Pi\u202em" }))).toBe("Pi⟨U+202E⟩m");
    }
    // the live service names the member even where the team no longer lists them
    expect(askedBy(s(), ask("buddy", { member: "Ploy" }))).toBe("Ploy");
  });
});

describe("the face of who asks", () => {
  const face = (a: Ask) => renderToString(<>{askerFace(s(), a, 40)}</>);

  // A member's own chat has the key of a chat outside the main ones, and was taken for a coding chat, whose mark it has none of: the place of
  // the face stood empty (item 382c).
  it("is the member's own in a chat of theirs, as in their main chat", () => {
    expect(face(ask("nam"))).toContain('data-face="nam"');
    expect(face(ask(THREAD))).toContain('data-face="nam"');
    expect(face(ask(THREAD))).toMatch(/<svg/);
  });

  it("is the member's the ask names, and the agent's mark for a coding chat", () => {
    expect(face(ask("buddy", { memberId: "pim" }))).toContain('data-face="pim"');
    expect(face(ask(LANE))).not.toContain("data-face");
  });

  it("is the member's own when the ask names the workspace shown", () => {
    const here = { id: s().shops.current!, name: "Here", role: "owner" };
    expect(face(ask("buddy", { memberId: "nam", shop: here }))).toContain('data-face="nam"');
  });

  it("is, for an ask of another workspace, of that team's member asking, and never of the one here who has the same id", () => {
    const here = s().shops.current;
    const there = face(ask("buddy", { memberId: "nam", shop: { id: `${here}-other`, name: "Other", role: "owner" } }));
    expect(there).not.toContain("data-face");
    expect(there).toContain('data-s="ask"');
    expect(there).toMatch(/<svg/);
    // a question names its workspace in another field
    expect(face({ bot: "buddy", ts: 1, item: { kind: "clarify", id: "q", ts: 1, request_id: "q", question: "Which?", shopId: `${here}-other` } } as unknown as Ask)).not.toContain("data-face");
  });
});
