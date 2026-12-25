import { describe, expect, it } from "vitest";
import { memoryMailStorage } from "../src/index";
import { mailContract } from "./mail-contract";

mailContract("in memory", (body) => body(memoryMailStorage()));

describe("mail storage in memory", () => {
  it("shares nothing with its callers, whichever way a value goes", () => {
    const storage = memoryMailStorage();
    const given = { list: ["a"] };
    storage.transaction((kv) => kv.put("key", given));
    given.list.push("b");
    const read = storage.transaction((kv) => kv.get("key")) as { list: string[] };
    expect(read).toEqual({ list: ["a"] });
    read.list.push("c");
    expect(storage.transaction((kv) => kv.get("key"))).toEqual({ list: ["a"] });
  });

  it("undoes every write of a step that throws, deletes among them", () => {
    const storage = memoryMailStorage();
    storage.transaction((kv) => kv.put("kept", 1));
    expect(() => storage.transaction((kv) => {
      kv.put("kept", 2);
      kv.put("new", 3);
      kv.delete("kept");
      expect(kv.get("kept")).toBeUndefined();
      throw new Error("half way");
    })).toThrow("half way");
    expect(storage.transaction((kv) => [kv.get("kept"), kv.get("new")])).toEqual([1, undefined]);
  });
});
