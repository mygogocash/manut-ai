// The look editor's rules (item 322, lookDraft.ts): what counts as a change, why Save waits, and the words the face is read by.
import type { FacePick } from "@manut/faces";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { changed, choicesOpen, cleanName, commitLook, draftOf, lookChanged, lookWords, nameChanged, saveBlock, savePlan, type LookDraft } from "./lookDraft";

afterEach(() => setLang("en"));

const nam = draftOf({ colour: "peach", accessory: "headset" }, "Nam");

describe("a change in the look editor", () => {
  it("opens on the member's own look and name", () => {
    expect(nam).toEqual({ colour: "peach", accessory: "headset", name: "Nam" });
    expect(changed(nam, nam)).toBe(false);
  });

  it("is a change of colour, of thing or of name, each told apart", () => {
    expect(lookChanged(nam, { ...nam, colour: "mint" })).toBe(true);
    expect(lookChanged(nam, { ...nam, accessory: "none" })).toBe(true);
    expect(lookChanged(nam, { ...nam, name: "Namm" })).toBe(false);
    expect(nameChanged(nam, { ...nam, name: "Namm" })).toBe(true);
    expect(changed(nam, { ...nam, accessory: "cap" })).toBe(true);
  });

  it("does not count spaces the runtime would drop: a name is kept squeezed, as the runtime keeps it", () => {
    expect(cleanName("  Nam   the  seller ")).toBe("Nam the seller");
    expect(nameChanged(nam, { ...nam, name: " Nam  " })).toBe(false);
    expect(changed(nam, { ...nam, name: "Nam " })).toBe(false);
  });
});

describe("what a Save does", () => {
  it("renames the member, as the runtime keeps names, and keeps the look, each only when it changed", () => {
    expect(savePlan(nam, { ...nam, name: "  Nam  the seller " }, true)).toEqual({ rename: "Nam the seller", look: false });
    expect(savePlan(nam, { ...nam, colour: "mint" }, true)).toEqual({ rename: null, look: true });
    expect(savePlan(nam, { ...nam, colour: "mint", name: "Namm" }, true)).toEqual({ rename: "Namm", look: true });
    // an empty name gives the member back its own, so it is still a rename, to ""
    expect(savePlan(nam, { ...nam, name: "  " }, true)).toEqual({ rename: "", look: false });
    expect(savePlan(nam, nam, true)).toEqual({ rename: null, look: false });
  });

  it("never renames on a runtime that cannot, so a new look there is kept and never refused for a name", () => {
    expect(savePlan(nam, { ...nam, colour: "mint", name: "Namm" }, false)).toEqual({ rename: null, look: true });
    expect(savePlan(nam, { ...nam, name: "Namm" }, false)).toEqual({ rename: null, look: false });
  });
});

describe("a Save's steps", () => {
  /** A store that records what a Save asks of it, its rename answering when the test says. */
  function fakeStore(refuse?: string) {
    const calls: string[] = [];
    let answer = () => {};
    const store = {
      renameBot: (bot: string, name: string) => {
        calls.push(`rename ${bot} to ${name}`);
        return new Promise<void>((done, fail) => (answer = () => (refuse ? fail(new Error(refuse)) : done())));
      },
      setFaceLook: (bot: string, pick: FacePick | null, team?: string) => void calls.push(`look ${bot} ${pick?.colour}/${pick?.accessory} for ${team}`),
    };
    return { store, calls, answer: () => answer() };
  }

  it("renames first, then keeps the look for the team the editor opened on, whichever shop is shown when the rename answers", async () => {
    const f = fakeStore();
    const saving = commitLook(f.store, "nam", "https://dev.manut.xyz s1", { ...nam, colour: "mint", name: "Namm" }, { rename: "Namm", look: true });
    // nothing is kept while the rename is on its way
    expect(f.calls).toEqual(["rename nam to Namm"]);
    f.answer();
    await saving;
    // the team it was given, never read again from the store: a shop switched meanwhile cannot take the look
    expect(f.calls).toEqual(["rename nam to Namm", "look nam mint/headset for https://dev.manut.xyz s1"]);
  });

  it("keeps nothing when the runtime refuses the name, and the refusal reaches the editor", async () => {
    const f = fakeStore("name is too long (65 characters, max 64)");
    const saving = commitLook(f.store, "nam", "practice", { ...nam, colour: "mint", name: "x".repeat(65) }, { rename: "x".repeat(65), look: true });
    f.answer();
    await expect(saving).rejects.toThrow("name is too long");
    expect(f.calls).toEqual([`rename nam to ${"x".repeat(65)}`]);
  });

  it("keeps the look at once where there is no rename, and asks nothing when nothing changed", async () => {
    const f = fakeStore();
    await commitLook(f.store, "nam", "practice", { ...nam, accessory: "cap" }, { rename: null, look: true });
    expect(f.calls).toEqual(["look nam peach/cap for practice"]);
    const g = fakeStore();
    await commitLook(g.store, "nam", "practice", nam, { rename: null, look: false });
    expect(g.calls).toEqual([]);
  });

  it("on a runtime that cannot rename (Connected, for now), a new colour and a changed name keep the look and never ask for the rename", async () => {
    // CodeRabbit's Major on #472: the changed name went to a runtime that refuses every rename, and the refusal ended the Save
    // before the look, which is kept on this computer and needs no runtime, was kept. The plan and the steps here are the two the
    // editor's Save runs, in its order, for the case the finding names: if the plan asked for the rename, the refusal would reject.
    const calls: string[] = [];
    const connected = {
      renameBot: async (bot: string, name: string) => {
        calls.push(`rename ${bot} to ${name}`);
        throw new Error("Not yet");
      },
      setFaceLook: (bot: string, pick: FacePick | null, team?: string) => void calls.push(`look ${bot} ${pick?.colour}/${pick?.accessory} for ${team}`),
    };
    const to: LookDraft = { ...nam, colour: "mint", name: "Namm" };
    await commitLook(connected, "nam", "https://dev.manut.xyz s1", to, savePlan(nam, to, false));
    expect(calls).toEqual(["look nam mint/headset for https://dev.manut.xyz s1"]);
  });
});

describe("why Save waits", () => {
  it("never for the owner on a connected app", () => {
    expect(saveBlock({ manut: false, helper: false, online: true })).toBeNull();
  });

  it("for Manut's own face first, then for a helper, then while offline", () => {
    expect(saveBlock({ manut: true, helper: true, online: false })).toBe("manut");
    expect(saveBlock({ manut: false, helper: true, online: false })).toBe("helper");
    expect(saveBlock({ manut: false, helper: false, online: false })).toBe("offline");
  });

  it("leaves the choices open offline, so a look can be tried, but shows Manut's face and a helper's view as they are", () => {
    expect(choicesOpen(null)).toBe(true);
    expect(choicesOpen("offline")).toBe(true);
    expect(choicesOpen("manut")).toBe(false);
    expect(choicesOpen("helper")).toBe(false);
  });
});

describe("the words the face is read by", () => {
  it("say the name, the colour in the sentence's case and the thing worn, as the flow writes them", () => {
    expect(lookWords(nam, "nam")).toBe("Nam, peach, with a headset");
    expect(lookWords({ ...nam, colour: "butter", accessory: "bowtie" }, "nam")).toBe("Nam, butter, with a bow tie");
    expect(lookWords({ ...nam, accessory: "glasses" }, "nam")).toBe("Nam, peach, with glasses");
  });

  it("leave the thing out when it wears nothing, and name a member with an empty name field by its default", () => {
    expect(lookWords({ ...nam, accessory: "none" }, "nam")).toBe("Nam, peach");
    expect(lookWords({ ...nam, name: "   " }, "nam")).toBe("nam, peach, with a headset");
  });

  it("read in the person's language", () => {
    setLang("ja");
    expect(lookWords(nam, "nam")).toBe("Nam、ピーチ、ヘッドセットを着用");
    setLang("zh");
    expect(lookWords({ ...nam, accessory: "none" }, "nam")).toBe("Nam，桃色");
  });
});
