// How the phone reads an approval from the Mac (packages/machine-client/src/wire.ts `readAsk`), item 117: the command whole with its line
// breaks, and a command the Mac marked too long for a phone never offers Allow once here, whatever the offers say.
import { describe, expect, it } from "vitest";
import { readAsk } from "../src/wire";

const approval = (over: Record<string, unknown> = {}) => ({ kind: "approval", id: "r", revision: 1, open: true, ts: 1, title: "Run this command?", command: "pnpm test\ngit push origin main", offers: ["once", "deny"], ...over });

describe("an approval as the phone reads it", () => {
  it("keeps the command whole, its line breaks too", () => {
    expect(readAsk(approval())).toMatchObject({ command: "pnpm test\ngit push origin main", offers: ["once", "deny"] });
    expect(readAsk(approval())).not.toHaveProperty("long");
  });

  it("never offers Allow once for a command the Mac could not send whole", () => {
    expect(readAsk(approval({ long: true }))).toMatchObject({ long: true, offers: ["deny"] });
    // only `true` marks it: anything else is read as an ordinary command
    expect(readAsk(approval({ long: "yes" }))).not.toHaveProperty("long");
  });

  it("never offers Allow once for a command the Mac keeps because it may hold a key (item 121)", () => {
    expect(readAsk(approval({ command: "", keyed: true }))).toMatchObject({ keyed: true, command: "", offers: ["deny"] });
    expect(readAsk(approval({ keyed: 1 }))).not.toHaveProperty("keyed");
  });

  it("keeps the Mac's mark that a command holds hidden characters, which it shows as marks (item 121)", () => {
    expect(readAsk(approval({ command: "rm -rf build⟨U+202E⟩src", hidden: true }))).toMatchObject({ hidden: true, offers: ["once", "deny"] });
    expect(readAsk(approval({ hidden: "yes" }))).not.toHaveProperty("hidden");
  });
});
