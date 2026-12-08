// How the phone reads an approval's plain sentence from the Mac (wire.ts `readPlain`, item 309c). Every shape the Mac can
// send is listed and tested: no field (an older Mac), each kind of sentence with what it needs, and every malformed one,
// which reads as no sentence so the phone draws the raw title as before. A name that is not a part of the title is refused,
// so a sentence never shows more than the title did.
import { describe, expect, it } from "vitest";
import { PLAIN_FILES_MAX, readAsk, readPlain } from "../src/wire";

const approval = (over: Record<string, unknown> = {}) => ({ kind: "approval", id: "r", revision: 1, open: true, ts: 1, title: "Allow Write to change notes.txt?", command: "", offers: ["once", "deny"], ...over });

describe("an approval's plain sentence as the phone reads it", () => {
  it("reads none from an older Mac that sends no field, and the ask stays as it was", () => {
    const ask = readAsk(approval());
    expect(ask).not.toHaveProperty("plain");
    expect(ask).toMatchObject({ title: "Allow Write to change notes.txt?", offers: ["once", "deny"] });
  });

  it("reads each kind of sentence with exactly what it needs", () => {
    const t = "Allow Write to change notes.txt?";
    for (const says of ["run", "changeAny", "deleteAny", "readAny", "fetch"]) expect(readPlain({ says }, t)).toEqual({ says, files: [] });
    for (const says of ["change", "delete", "read"]) expect(readPlain({ says, file: "notes.txt" }, t)).toEqual({ says, file: "notes.txt", files: [] });
    for (const says of ["changeN", "deleteN", "readN"]) expect(readPlain({ says, n: 3 }, t)).toEqual({ says, n: 3, files: [] });
    expect(readPlain({ says: "tool", tool: "Write" }, t)).toEqual({ says: "tool", tool: "Write", files: [] });
    expect(readPlain({ says: "changeAny", files: ["notes.txt"] }, t)).toEqual({ says: "changeAny", files: ["notes.txt"] });
    expect(readAsk(approval({ plain: { says: "change", file: "notes.txt" } }))).toMatchObject({ plain: { says: "change", file: "notes.txt" } });
  });

  it("reads anything malformed as no sentence, and the ask itself still reads", () => {
    const t = "Allow Write to change notes.txt?";
    const bad: unknown[] = [
      null,
      "run",
      ["run"],
      {},
      { says: 1 },
      { says: "explode" }, // a newer Mac's sentence this build does not know
      { says: "change" }, // no file
      { says: "change", file: 5 },
      { says: "change", file: "" },
      { says: "changeN" }, // no count
      { says: "changeN", n: "3" },
      { says: "changeN", n: 1.5 },
      { says: "changeN", n: 1 }, // one file is "change", never "1 files"
      { says: "changeN", n: Number.MAX_SAFE_INTEGER + 2 },
      { says: "tool" },
      { says: "tool", tool: "" },
      { says: "run", files: "notes.txt" },
      { says: "run", files: [1] },
      { says: "run", files: [""] },
    ];
    for (const value of bad) {
      expect(readPlain(value, t)).toBeNull();
      const ask = readAsk(approval({ plain: value }));
      expect(ask).toMatchObject({ title: t, offers: ["once", "deny"] });
      expect(ask).not.toHaveProperty("plain");
    }
  });

  it("refuses any name that is not a part of the title", () => {
    const t = "Allow Write to change notes.txt?";
    expect(readPlain({ says: "change", file: "/Users/me/secret.txt" }, t)).toBeNull();
    expect(readPlain({ says: "tool", tool: "Bash" }, t)).toBeNull();
    expect(readPlain({ says: "changeAny", files: ["notes.txt", "other.txt"] }, t)).toBeNull();
  });

  it("takes at most PLAIN_FILES_MAX names, and refuses one more", () => {
    const t = "Allow Write to change a?";
    expect(readPlain({ says: "changeAny", files: Array(PLAIN_FILES_MAX).fill("a") }, t)).toMatchObject({ files: Array(PLAIN_FILES_MAX).fill("a") });
    expect(readPlain({ says: "changeAny", files: Array(PLAIN_FILES_MAX + 1).fill("a") }, t)).toBeNull();
  });
});
