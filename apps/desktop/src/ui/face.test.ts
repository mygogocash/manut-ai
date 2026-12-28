// A member's face (item 322): which state it shows for each of the app's member statuses, which look each member wears
// (Manut's logo, the person's choice, the member's own default, or a colour no one else on the team has), and a person's
// round face. The drawing itself is @manut/faces' (its own tests); face.css only boxes it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FAMILY, MANUT_LOOK, OWNER_LOOK, SWATCHES, lookOf, type FacePick } from "@manut/faces";
import { BUDDY, DEFAULT_PICKS, DOT_BELOW, DOT_STATES, FACE_SIZE_RANGE, SIDE_MENU_FACE, faceState, faceStateIn, lookIn, memberLook, personFace, pickIn, shownId, teamLooks, wearsDot } from "./face";
import type { MemberStatus } from "../pages/team";
import { teamKey } from "../runtime";
import type { AppState } from "../state/store";

const FACE_CSS = readFileSync(join(__dirname, "face.css"), "utf8");
const grounds = SWATCHES.map((s) => s.ground);

describe("a member's face state", () => {
  it("maps each of the app's statuses to a face: work moves, an ask raises a hand, paused closes the eye", () => {
    // Checking (the agent is still starting) shows no state either: nothing is known, so the face does not guess one.
    const all: Record<MemberStatus, string | null> = { working: "work", needs: "ask", paused: "paused", idle: "idle", stuck: "idle", offline: null, checking: null, unread: null };
    for (const [status, st] of Object.entries(all)) expect(faceState(status as MemberStatus), status).toBe(st);
  });

  const state = () =>
    ({
      bots: [
        { name: "nam", status: "online", running: true },
        { name: "pim", status: "online", running: false },
        { name: "ton", status: "online", running: false, paused: true },
        { name: "kit", status: "offline", running: false },
      ],
      chats: {
        pim: { items: [{ kind: "approval", id: "a1", ts: 1 }], turn: null, lastTurn: null },
        ton: { items: [], turn: null, lastTurn: { id: "l", outcome: "error" } },
      },
      shops: { list: [], current: null, left: [], dismissed: [], switching: null },
    }) as unknown as AppState;

  it("reads the store by the Team page's own rule: working, an ask waiting, paused, not connected, unknown", () => {
    const s = state();
    expect(faceStateIn(s, "nam")).toBe("work");
    expect(faceStateIn(s, "pim")).toBe("ask");
    expect(faceStateIn(s, "ton")).toBe("paused");
    expect(faceStateIn(s, "kit")).toBeNull();
    expect(faceStateIn(s, "nobody")).toBeNull();
  });

  it("works a member's state out again when the store's team or chats change; a turn that failed stands the face at rest", () => {
    const s = state();
    expect(faceStateIn(s, "nam")).toBe("work");
    const stopped = { ...s, bots: s.bots.map((b) => (b.name === "nam" ? { ...b, running: false } : b)) };
    expect(faceStateIn(stopped, "nam")).toBe("idle");
    const failed = { ...stopped, chats: { ...stopped.chats, nam: { items: [], turn: null, lastTurn: { id: "x", outcome: "error" } } } } as unknown as AppState;
    expect(faceStateIn(failed, "nam")).toBe("idle");
  });

  // Item 381a: an ask raised in Manut's chat raises the hand of the member who asks, in the workspace it is asked in.
  it("raises the hand of the member who asks, and lowers it when another workspace is shown", () => {
    const at = (current: string) =>
      ({
        ...state(),
        bots: ["buddy", "nam"].map((name) => ({ name, status: "online", running: false })),
        chats,
        shops: { list: [], current, left: [], dismissed: [], switching: null },
      }) as unknown as AppState;
    const chats = { buddy: { items: [{ kind: "approval", id: "a1", ts: 1, memberId: "nam", shop: { id: "a", name: "A", role: "owner" } }], turn: null, lastTurn: null } };
    expect(faceStateIn(at("a"), "nam")).toBe("ask");
    expect(faceStateIn(at("a"), "buddy")).toBe("idle");
    const b = at("b");
    expect(faceStateIn({ ...b, bots: at("a").bots }, "nam")).toBe("idle");
    // the same team and chats with only the workspace changed: the state is worked out again
    const same = at("a");
    expect(faceStateIn(same, "nam")).toBe("ask");
    expect(faceStateIn({ ...same, shops: { ...same.shops, current: "b" } }, "nam")).toBe("idle");
  });

  // Item 382c: a thing asked of a member from Home has a chat of its own, so their face said they were at rest while they worked in it.
  it("works while a turn runs in a chat of the member's own, or while the runtime lists one that was not read yet", () => {
    const s = state();
    expect(faceStateIn(s, "pim")).toBe("ask");
    const free = { ...s, chats: { ...s.chats, pim: { items: [], turn: null, lastTurn: null } } } as unknown as AppState;
    expect(faceStateIn(free, "pim")).toBe("idle");
    expect(faceStateIn({ ...free, chats: { ...free.chats, "fold:pim:t1": { items: [], turn: { id: "t", startedAt: 1 }, lastTurn: null } } } as unknown as AppState, "pim")).toBe("work");
    // the same team and chats with only the list of chats changed: the state is worked out again
    expect(faceStateIn(free, "pim")).toBe("idle");
    expect(faceStateIn({ ...free, threads: { pim: [{ thread: "t1", running: true }] } } as unknown as AppState, "pim")).toBe("work");
  });

  it("puts a dot on a face too small for its drawing to say an ask, work or done", () => {
    expect(DOT_BELOW).toBe(24);
    expect([...DOT_STATES].sort()).toEqual(["ask", "done", "work"]);
    for (const st of ["ask", "done", "work"] as const) {
      expect(wearsDot(st, 18, false), st).toBe(true);
      expect(wearsDot(st, 23, false), st).toBe(true);
      // at 24px and up the drawing says it: the raised hand, the cheer, the laptop
      expect(wearsDot(st, 24, false), st).toBe(false);
      expect(wearsDot(st, 56, false), st).toBe(false);
    }
    // the states with no dot never wear one, however small, and a face showing no state wears none either
    for (const st of ["idle", "join", "paused", null] as const) expect(wearsDot(st, 18, false), String(st)).toBe(false);
  });

  it("always puts the dot over the member's own picture, which cannot show a state, and only for a state that has one", () => {
    for (const st of ["ask", "done", "work"] as const) expect(wearsDot(st, 56, true), st).toBe(true);
    for (const st of ["idle", "join", "paused", null] as const) expect(wearsDot(st, 56, true), String(st)).toBe(false);
  });
});

describe("a member's id as a person reads it (item 320)", () => {
  it("reads Manut's id, which is `buddy` on the wire, as manut, and leaves every other member's id as it is", () => {
    expect(BUDDY).toBe("buddy");
    expect(shownId(BUDDY)).toBe("manut");
    expect(shownId("nam")).toBe("nam");
    expect(shownId("kit")).toBe("kit");
    expect(shownId("kami")).toBe("kami");
    // only the whole id is Manut's: an id that merely holds the letters is not
    expect(shownId("buddy-2")).toBe("buddy-2");
  });
});

describe("a member's look", () => {
  it("draws Manut as the logo, and the app's members dressed as the redesign's members who do the same work", () => {
    const looks = teamLooks([BUDDY, "nam", "pim", "ton", "kit"]);
    expect(looks.get(BUDDY)).toBe(MANUT_LOOK);
    expect(looks.get("nam")).toEqual(FAMILY.mali);
    expect(looks.get("pim")).toEqual(FAMILY.ploy);
    expect(looks.get("ton")).toEqual(FAMILY.arm);
    expect(looks.get("kit")).toEqual(FAMILY.kit);
    // the redesign's own names wear their own
    for (const m of ["mali", "nok", "ploy", "arm"]) expect(teamLooks([m]).get(m), m).toEqual(FAMILY[m]);
  });

  it("gives a member the person added a colour no one else on the team has, wearing nothing", () => {
    const looks = teamLooks([BUDDY, "nam", "pim", "ton", "kit", "stock", "ads"]);
    const taken = new Set(["nam", "pim", "ton", "kit"].map((m) => looks.get(m)!.ground));
    for (const m of ["ads", "stock"]) {
      expect(taken.has(looks.get(m)!.ground), m).toBe(false);
      expect(looks.get(m)!.accessory).toBe("none");
    }
    expect(looks.get("ads")!.ground).not.toBe(looks.get("stock")!.ground);
  });

  it("is the same whatever order the team is listed in, and comes round again only past the set", () => {
    const a = teamLooks(["kami", "friren", "default", "omh-tui"]);
    const b = teamLooks(["omh-tui", "default", "friren", "kami"]);
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
    expect(new Set([...a.values()].map((l) => l.ground)).size).toBe(4);
    const ids = Array.from("abcdefgh");
    const many = teamLooks(ids);
    expect(ids.map((m) => many.get(m)!.ground)).toEqual([...grounds, grounds[0]]);
  });

  it("wears the person's choice over the member's own, and the choice's colour is then taken", () => {
    const chosen: Record<string, FacePick> = { nam: { colour: "mint", accessory: "glasses" }, stock: { colour: "sky", accessory: "flower" } };
    const looks = teamLooks(["nam", "kit", "stock", "ads"], chosen);
    expect(looks.get("nam")).toEqual(lookOf(chosen.nam));
    expect(looks.get("stock")).toEqual(lookOf(chosen.stock));
    // Kit keeps its own sky even though the person chose sky for another: a choice is the person's to make
    expect(looks.get("kit")).toEqual(FAMILY.kit);
    expect([lookOf(chosen.nam).ground, FAMILY.kit.ground]).not.toContain(looks.get("ads")!.ground);
    // Manut cannot be changed, whatever is kept for it
    expect(teamLooks([BUDDY], { [BUDDY]: { colour: "rose", accessory: "bowtie" } }).get(BUDDY)).toBe(MANUT_LOOK);
  });

  it("reads only a member's own entry, so a member named like a property every object has still takes a free colour", () => {
    const looks = teamLooks(["constructor", "toString"], {});
    expect(looks.get("constructor")!.accessory).toBe("none");
    expect(grounds).toContain(looks.get("constructor")!.ground);
    expect(looks.get("constructor")!.ground).not.toBe(looks.get("toString")!.ground);
    expect(memberLook("constructor").accessory).toBe("none");
  });

  it("keeps a look for a member the store does not list, from the choice, the default or the id alone", () => {
    expect(memberLook("nam")).toEqual(FAMILY.mali);
    expect(memberLook(BUDDY)).toBe(MANUT_LOOK);
    expect(memberLook("gone")).toEqual(memberLook("gone"));
    expect(grounds).toContain(memberLook("gone").ground);
    expect(memberLook("gone", { gone: { colour: "aqua", accessory: "bowtie" } })).toEqual(lookOf({ colour: "aqua", accessory: "bowtie" }));
  });

  it("reads the store's team and choices, the same object until either changes, so a face draws again only then", () => {
    const bots = [{ name: "nam" }, { name: "stock" }];
    const s = { bots, ui: { faces: {} }, shops: { current: null } } as unknown as AppState;
    const first = lookIn(s, "stock");
    expect(lookIn(s, "stock")).toBe(first);
    expect(lookIn({ ...s, ui: { ...s.ui } }, "stock")).toBe(first);
    const chose = { bots, ui: { faces: { [teamKey(null)]: { stock: { colour: "rose", accessory: "flower" } } } } } as unknown as AppState;
    expect(lookIn(chose, "stock")).toEqual(lookOf({ colour: "rose", accessory: "flower" }));
    expect(lookIn(chose, "gone")).toEqual(memberLook("gone"));
    // a state with no choices at all (a test's stand-in) reads as none chosen
    expect(lookIn({ bots } as unknown as AppState, "nam")).toEqual(FAMILY.mali);
  });

  it("carries legacy saved looks cleanly and refuses corrupted picks at the render boundary", () => {
    // Legacy saved pick (colour + accessory, no head) carries over to its cast head.
    const legacy = teamLooks(["nam", "stock"], { stock: { colour: "mint", accessory: "glasses" } });
    expect(legacy.get("stock")).toEqual(lookOf({ colour: "mint", accessory: "glasses" }));
    expect(legacy.get("stock")?.head).toBe("nok");

    // Corrupted picks (unknown head, Manut's reserved head, raw hex colour) fail closed to defaults / free plain colour.
    const corrupted = {
      nam: { colour: "peach", accessory: "headset", head: "manut" },
      stock: { colour: "#FF0000", accessory: "cap" },
      ads: { colour: "sky", accessory: "cap", head: "dragon" },
    } as unknown as Record<string, FacePick>;
    const looks = teamLooks(["nam", "stock", "ads"], corrupted);
    expect(looks.get("nam")).toEqual(FAMILY.mali);
    expect(looks.get("stock")?.accessory).toBe("none");
    expect(looks.get("stock")?.plain).toBe(true);
    expect(looks.get("ads")?.accessory).toBe("none");
    expect(looks.get("ads")?.plain).toBe(true);
    expect(SIDE_MENU_FACE).toBe(36);
    expect(FACE_SIZE_RANGE).toEqual({ min: 20, max: 144 });
  });

  it("opens the look editor on what the member wears now, said as a choice of the set", () => {
    const s = { bots: [{ name: "nam" }, { name: "stock" }], ui: { faces: {} } } as unknown as AppState;
    expect(pickIn(s, "nam")).toEqual(DEFAULT_PICKS.nam);
    const stock = pickIn(s, "stock");
    expect(stock.accessory).toBe("none");
    expect(lookOf(stock).ground).toBe(lookIn(s, "stock").ground);
    const chose = { ...s, ui: { faces: { [teamKey(null)]: { nam: { colour: "aqua", accessory: "cap" } } } } } as unknown as AppState;
    expect(pickIn(chose, "nam")).toEqual({ colour: "aqua", accessory: "cap" });
  });

  it("draws a look only on the team it was chosen in: Practice's Nam and each shop's Nam are their own", () => {
    // every team has a Nam (runtime/index.ts teamKey), so a choice for one never dresses another
    const bots = [{ name: "nam" }, { name: "pim" }];
    const faces = { [teamKey(null)]: { nam: { colour: "aqua", accessory: "cap" } }, [teamKey("s1")]: { nam: { colour: "rose", accessory: "flower" } } };
    const at = (current: string | null) => ({ bots, ui: { faces }, shops: { current } }) as unknown as AppState;
    expect(lookIn(at(null), "nam")).toEqual(lookOf({ colour: "aqua", accessory: "cap" }));
    expect(lookIn(at("s1"), "nam")).toEqual(lookOf({ colour: "rose", accessory: "flower" }));
    // a shop with no choices of its own: each member's own default, in the editor too
    expect(lookIn(at("s2"), "nam")).toEqual(FAMILY.mali);
    expect(pickIn(at("s2"), "nam")).toEqual(DEFAULT_PICKS.nam);
  });
});

describe("a person's face", () => {
  it("is round and wears nothing: the owner on the logo's ground, a helper in a colour from their id", () => {
    expect(personFace(null)).toBe(OWNER_LOOK);
    const helper = personFace("h-12");
    expect(helper.round).toBe(true);
    expect(helper.accessory).toBeUndefined();
    expect(grounds).toContain(helper.ground);
    expect(personFace("h-12")).toEqual(helper);
  });
});

describe("face.css", () => {
  it("only boxes the face: no move of its own, since every face's move is the faces package's", () => {
    const text = FACE_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(text).not.toMatch(/@keyframes|animation|transition/);
    expect(text).toContain(".ui-av{position:relative;display:block;flex:none}");
  });

  it("colours the dot by the state it says: amber asks, blue works, green is done", () => {
    expect(FACE_CSS).toMatch(/\.ui-av\.dot\[data-s="ask"\]::after[^{]*\{background:var\(--aui-amber\)\}/);
    expect(FACE_CSS).toContain('.ui-av.dot[data-s="work"]::after{background:var(--aui-blue)}');
    expect(FACE_CSS).toContain('.ui-av.dot[data-s="done"]::after{background:var(--aui-green)}');
  });

  it("uses 30% portrait ground radius (never 22.5%) and preserves the ground-color ring on overlapping chat faces", () => {
    expect(FACE_CSS).toContain(".ui-av>.ui-av-pic{display:block;width:100%;height:100%;object-fit:cover;border-radius:30%}");
    expect(FACE_CSS).toContain(".ui-av.round>.ui-av-pic{border-radius:50%}");
    expect(FACE_CSS).toContain(".ui-av.ring{border-radius:30%;box-shadow:0 0 0 2px var(--face-ring,var(--main))}");
    expect(FACE_CSS).toContain(".ui-av.round.ring{border-radius:50%}");
    expect(FACE_CSS).toContain(".th-faces .th-face{border-radius:30%;box-shadow:0 0 0 2px var(--face-ring,var(--main))}");
    expect(FACE_CSS).not.toContain("border-radius:22.5%");
  });
});
