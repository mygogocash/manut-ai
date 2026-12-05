// @vitest-environment jsdom
// A preference kept on this computer, changed through its row (kept.ts, item 326): written, read back, and said in the row's words when it
// was not kept, with the control brought to what is kept. Each row that uses it is drawn and pressed in its own page's tests
// (GeneralKept.test.tsx, SoundsSaves.test.tsx, UpdatesPage.test.tsx); this is the helper alone, with a storage of its own making.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import { kept } from "./kept";

const WHY = "This computer would not keep it. Try again.";

/** A storage that keeps what it is given, unless told to drop writes (a full one) or to refuse reads (a shut one). */
function storage() {
  const m = new Map<string, string>();
  const me = { drops: false, shut: false };
  const stub = {
    getItem: (k: string) => {
      if (me.shut) throw new Error("shut");
      return m.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (me.shut) throw new Error("shut");
      if (!me.drops) m.set(k, v);
    },
  };
  return { me, stub };
}

describe("kept", () => {
  let disk: ReturnType<typeof storage>;
  // a preference as the app's writers have it: written without a word of failure, read straight back, the default when there is none
  const write = (v: string) => () => {
    try {
      disk.stub.setItem("pref", v);
    } catch {
      // the app's writers say nothing of a storage that refuses them: that is why a read-back is needed
    }
  };
  const read = () => {
    try {
      return disk.stub.getItem("pref") ?? "default";
    } catch {
      return "default";
    }
  };

  beforeEach(() => {
    setLang("en");
    disk = storage();
    vi.stubGlobal("localStorage", disk.stub);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("writes the choice, and hands what is kept to the control, when it held", () => {
    const show = vi.fn();
    kept(write("chosen"), read, "chosen", show);
    expect(disk.stub.getItem("pref")).toBe("chosen");
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith("chosen");
  });

  it("throws in the row's words for a write the storage dropped, and still hands the control what is kept", () => {
    kept(write("old"), read, "old");
    disk.me.drops = true;
    const show = vi.fn();
    expect(() => kept(write("new"), read, "new", show)).toThrow(WHY);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith("old");
  });

  it("does not need a control to hand it to", () => {
    expect(() => kept(write("chosen"), read, "chosen")).not.toThrow();
    disk.me.drops = true;
    expect(() => kept(write("next"), read, "next")).toThrow(WHY);
  });

  it("throws for a storage that cannot be read, though the choice is the default every read answers, and leaves the control as it was", () => {
    kept(write("other"), read, "other");
    disk.me.shut = true;
    const show = vi.fn();
    // "default" is what `read` says of a storage it cannot read, so the read-back matches the choice and proves nothing
    expect(() => kept(write("default"), read, "default", show)).toThrow(WHY);
    expect(show).not.toHaveBeenCalled();
    disk.me.shut = false;
    expect(disk.stub.getItem("pref")).toBe("other");
  });

  it("throws where there is no storage at all", () => {
    vi.stubGlobal("localStorage", undefined);
    const show = vi.fn();
    expect(() => kept(() => {}, () => "default", "default", show)).toThrow(WHY);
    expect(show).not.toHaveBeenCalled();
  });

  it("says it in the language the page has when it is asked, not the one it was loaded in", () => {
    disk.me.drops = true;
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(t("set.saveNotKept"), lang).not.toBe(WHY);
      expect(() => kept(write("x"), read, "x"), lang).toThrow(t("set.saveNotKept"));
    }
  });
});
