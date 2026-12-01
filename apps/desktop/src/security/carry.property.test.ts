import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { goes, scopeRefusal, setCarryStorage, throughOf, tookIn, withThrough, type Scope, type ThreadChip } from "../chat/box/carry";

const name = fc.array(fc.constantFrom(...Array.from("abcdef0123456789")), { minLength: 1, maxLength: 12 }).map((xs) => xs.join(""));
const chip = (scope: Scope, id: string): ThreadChip => ({ kind: "thread", id, ref: id, title: "Generated context", text: "Synthetic text.", scope });
afterEach(() => setCarryStorage(null));

// Item 121's original example crossed from a shop into a coding chat and then out to another shop.
describe("context grant properties from fix/shown-5", () => {
  it("retains every shop through an arbitrary chain of coding chats and refuses any other shop", () => {
    fc.assert(fc.property(fc.array(name, { minLength: 1, maxLength: 8 }), (shops) => {
      const values = new Map<string, string>();
      const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
      setCarryStorage(storage);
      let scope: Scope = {};
      const seen = new Set<string>();
      for (const [index, shop] of shops.entries()) {
        seen.add(shop);
        const key = `agent:forward-${index}`;
        tookIn(key, [chip(scope, "previous"), chip({ shop }, "new")]);
        scope = withThrough(key, { account: "claude:work" });
        expect(new Set(throughOf(key))).toEqual(seen);
        expect(scopeRefusal(scope, { shop: "outside-shop" })).toBe("shop");
        expect(goes([chip(scope, "forwarded")], { shop: "outside-shop" })).toEqual([]);
        expect(scopeRefusal(scope, { account: "claude:work" })).toBeNull();
      }
      // Re-reading the saved record must preserve the same restrictions after an app restart.
      setCarryStorage(storage);
      expect(new Set(throughOf(`agent:forward-${shops.length - 1}`))).toEqual(seen);
    }), propertyOptions);
  });

  it("never forwards generated context between different accounts of the same agent", () => {
    fc.assert(fc.property(name, name, (first, second) => {
      const from = { account: `claude:a-${first}` };
      const to = { account: `claude:b-${second}` };
      expect(scopeRefusal(from, to)).toBe("account");
      expect(goes([chip(from, "scoped")], to)).toEqual([]);
      expect(goes([chip(from, "scoped")], from)).toHaveLength(1);
    }), propertyOptions);
  });
});
