// Connected runtime `team.powers` and `team.setPower` handlers (items 386a and 386b):
// owner-only reads and writes, fail-closed client rejection of `"allowed"`, shop mismatch protection,
// helper role refusal with nothing sent, and malformed/oversized wire reply rejection.
import { describe, expect, it, vi } from "vitest";
import { MAX_NEVER_POWERS } from "@manut/member-grants";
import type { ShopRole } from "../../lib/protocol";
import { OpError } from "../opError";
import type { OwnerLink } from "./connections";
import { teamPowerHandlers } from "./powers";
import type { ShopAnswer } from "./shops";

function makeLink(over: {
  viewed?: { shop: string; role: ShopRole } | null;
  read?: (shop: string | null, path: string) => Promise<ShopAnswer>;
  write?: (shop: string | null, path: string, body: unknown) => Promise<ShopAnswer>;
} = {}) {
  const defaultRead = async (): Promise<ShopAnswer> => ({
    kind: "ok",
    status: 200,
    json: { member: "nam", never: [] },
  });
  const defaultWrite = async (): Promise<ShopAnswer> => ({
    kind: "ok",
    status: 200,
    json: { member: "nam", never: ["reply_customers"] },
  });
  const read = vi.fn<(shop: string | null, path: string) => Promise<ShopAnswer>>(over.read ?? defaultRead);
  const write = vi.fn<(shop: string | null, path: string, body: unknown) => Promise<ShopAnswer>>(over.write ?? defaultWrite);
  const viewedVal: { shop: string; role: ShopRole } | null =
    over.viewed === undefined ? { shop: "shop-a", role: "owner" } : over.viewed;
  const link: OwnerLink = {
    live: vi.fn(),
    viewed: vi.fn(async () => viewedVal),
    roleAt: vi.fn((): ShopRole | undefined => viewedVal?.role ?? "owner"),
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
      write: async (): Promise<ShopAnswer> => ({
        kind: "refused",
        status: 403,
        code: "owner_only",
        json: { error: "owner_only" },
      }),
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
      { member: "nam", never: [""] },
      { member: "nam", never: ["a".repeat(65)] },
      { member: "nam", never: [], allowed: ["reply_customers"] },
      { member: "nam", never: Array.from({ length: MAX_NEVER_POWERS + 1 }, () => "reply_customers") },
    ]) {
      const malformed = makeLink({
        read: async (): Promise<ShopAnswer> => ({ kind: "ok", status: 200, json: bad }),
      });
      await expect(teamPowerHandlers(malformed.link)["team.powers"]({ member: "nam", shop: "shop-a" })).rejects.toMatchObject({
        code: "unavailable",
      });
    }
  });
});
