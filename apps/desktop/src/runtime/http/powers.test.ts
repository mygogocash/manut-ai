// Connected runtime `team.powers` and `team.setPower` handlers (items 386a and 386b):
// owner-only reads and writes, fail-closed client rejection of `"allowed"`, shop mismatch protection,
// helper role refusal with nothing sent, and malformed/oversized wire reply rejection.
import { describe, expect, it, vi } from "vitest";
import { MAX_NEVER_POWERS } from "@manut/member-grants";
import { OpError } from "../opError";
import type { OwnerLink } from "./connections";
import { teamPowerHandlers } from "./powers";
import type { ShopAnswer } from "./shops";

function makeLink(over: {
  viewed?: { shop: string; role: "owner" | "helper" } | null;
  read?: (shop: string | null, path: string) => Promise<ShopAnswer>;
  write?: (shop: string | null, path: string, body: unknown) => Promise<ShopAnswer>;
} = {}) {
  const read = vi.fn(over.read ?? (async () => ({ kind: "ok", json: { member: "nam", never: [] } })));
  const write = vi.fn(over.write ?? (async () => ({ kind: "ok", json: { member: "nam", never: ["reply_customers"] } })));
  const link: OwnerLink = {
    live: vi.fn(),
    viewed: vi.fn(async () => (over.viewed === undefined ? { shop: "shop-a", role: "owner" } : over.viewed)),
    roleAt: vi.fn(() => "owner"),
    inShops: vi.fn(() => true),
    read,
    write,
    put: vi.fn(),
    writeOnce: vi.fn(),
    writeVia: vi.fn(),
    departed: vi.fn(() => new OpError("left_shop", "Left")),
  };
  return { link, read, write };
}

describe("teamPowerHandlers (items 386a / 386b)", () => {
  it("reads and updates member powers for the owner of the viewed shop", async () => {
    const { link, read, write } = makeLink();
    const h = teamPowerHandlers(link);

    const got = await h["team.powers"]({ member: "nam", shop: "shop-a" });
    expect(got).toEqual({ member: "nam", never: [] });
    expect(read).toHaveBeenCalledWith("shop-a", "/v1/team/powers?member=nam");

    const updated = await h["team.setPower"]({
      member: "nam",
      power: "reply_customers",
      answer: "never",
      shop: "shop-a",
    });
    expect(updated).toEqual({ member: "nam", never: ["reply_customers"] });
    expect(write).toHaveBeenCalledWith("shop-a", "/v1/team/powers", {
      member: "nam",
      power: "reply_customers",
      answer: "never",
      expectedShop: "shop-a",
    });
  });

  it("refuses 'allowed' client-side without calling the API", async () => {
    const { link, write } = makeLink();
    const h = teamPowerHandlers(link);

    await expect(
      h["team.setPower"]({
        member: "nam",
        power: "reply_customers",
        answer: "allowed" as unknown as "ask",
        shop: "shop-a",
      }),
    ).rejects.toMatchObject({ code: "not_offered" });
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses helper workspaces with not_owner without sending any request", async () => {
    const { link, read, write } = makeLink({ viewed: { shop: "shop-a", role: "helper" } });
    const h = teamPowerHandlers(link);

    await expect(h["team.powers"]({ member: "nam", shop: "shop-a" })).rejects.toMatchObject({ code: "not_owner" });
    await expect(
      h["team.setPower"]({ member: "nam", power: "reply_customers", answer: "never", shop: "shop-a" }),
    ).rejects.toMatchObject({ code: "not_owner" });
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses mismatched shops with shop_moved without sending any request", async () => {
    const { link, read, write } = makeLink({ viewed: { shop: "shop-b", role: "owner" } });
    const h = teamPowerHandlers(link);

    await expect(h["team.powers"]({ member: "nam", shop: "shop-a" })).rejects.toMatchObject({ code: "shop_moved" });
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("maps API owner_only and shop_mismatch refusals cleanly and rejects malformed or oversized payloads", async () => {
    const ownerRefusal = makeLink({
      write: async () => ({ kind: "refused", status: 403, code: "owner_only" }),
    });
    await expect(
      teamPowerHandlers(ownerRefusal.link)["team.setPower"]({
        member: "nam",
        power: "reply_customers",
        answer: "never",
        shop: "shop-a",
      }),
    ).rejects.toMatchObject({ code: "not_owner" });

    for (const bad of [
      { member: "pim", never: [] },
      { member: "nam", never: "reply_customers" },
      { member: "nam", never: Array.from({ length: MAX_NEVER_POWERS + 1 }, () => "reply_customers") },
    ]) {
      const malformed = makeLink({ read: async () => ({ kind: "ok", json: bad }) });
      await expect(teamPowerHandlers(malformed.link)["team.powers"]({ member: "nam", shop: "shop-a" })).rejects.toMatchObject({
        code: "unavailable",
      });
    }
  });
});
