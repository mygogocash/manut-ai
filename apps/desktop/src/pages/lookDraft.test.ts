// The look editor's rules (item 322, lookDraft.ts): what counts as a change, why Save waits, and the words the face is read by.
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { changed, choicesOpen, cleanName, draftOf, lookChanged, lookWords, nameChanged, saveBlock, savePlan } from "./lookDraft";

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
