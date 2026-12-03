// Practice's consent to cloud work (consent.ts), through the in-process runtime as Settings › Permission asks for it: the person's
// own shop allowed nine days ago, a shop they made here never answered, a change kept with its time, only true or false taken,
// and Ran Pa Noi, where the person helps, refused as a helper's session is on the connected runtime.
import { beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { MockHost, MockRuntime } from "./index";
import { HELPED_SHOP, OWN_SHOP } from "./shops";

const T0 = 1_800_000_000;
const DAY = 86_400;

async function open(now = () => T0) {
  const host = new MockHost({ now });
  const rt = new MockRuntime(host);
  await rt.connect();
  return { rt, host };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: { code: string }) => e.code);

beforeEach(() => setLang("en"));

describe("Practice's consent to cloud work", () => {
  it("has the person's own shop allowed nine days ago", async () => {
    const { rt } = await open();
    expect(await rt.request("consent.read", {})).toEqual({ shop: OWN_SHOP, cloudWork: true, at: T0 - 9 * DAY });
  });

  it("takes it back and gives it again, each kept with the time it was answered, until the page is reset", async () => {
    let now = T0;
    const { rt, host } = await open(() => now);
    now = T0 + 60;
    expect(await rt.request("consent.set", { shop: OWN_SHOP, cloudWork: false })).toEqual({ shop: OWN_SHOP, cloudWork: false, at: T0 + 60 });
    expect(await rt.request("consent.read", {})).toEqual({ shop: OWN_SHOP, cloudWork: false, at: T0 + 60 });
    now = T0 + 120;
    expect(await rt.request("consent.set", { shop: OWN_SHOP, cloudWork: true })).toEqual({ shop: OWN_SHOP, cloudWork: true, at: T0 + 120 });
    host.reset();
    expect(await rt.request("consent.read", {})).toEqual({ shop: OWN_SHOP, cloudWork: true, at: T0 + 120 - 9 * DAY });
  });

  it("has a shop made in Practice never answered, which is no consent, and lets its owner give it", async () => {
    const { rt } = await open();
    const made = await (rt.request as unknown as (op: string, p: unknown) => Promise<{ shop: { id: string } }>)("shops.make", { name: "Khao Tom Fon", ownerName: "Fon", template: null });
    expect(await rt.request("consent.read", {})).toEqual({ shop: made.shop.id, cloudWork: false, at: null });
    expect(await rt.request("consent.set", { shop: made.shop.id, cloudWork: true })).toEqual({ shop: made.shop.id, cloudWork: true, at: T0 });
    // the person's own shop is its own record, untouched
    await rt.request("shops.switch", { shop: OWN_SHOP });
    expect(await rt.request("consent.read", {})).toEqual({ shop: OWN_SHOP, cloudWork: true, at: T0 - 9 * DAY });
  });

  it("refuses Ran Pa Noi, where the person helps, for reading, giving and taking back, and a shop that is not theirs", async () => {
    const { rt } = await open();
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    expect(await refusal(rt.request("consent.read", {}))).toBe("owner_only");
    expect(await refusal(rt.request("consent.set", { shop: HELPED_SHOP, cloudWork: true }))).toBe("owner_only");
    expect(await refusal(rt.request("consent.set", { shop: HELPED_SHOP, cloudWork: false }))).toBe("owner_only");
    expect(await refusal(rt.request("consent.set", { shop: "practice:elsewhere", cloudWork: false }))).toBe("not_found");
  });

  it("takes exactly true or false, as the API does, and keeps nothing else", async () => {
    const { rt } = await open();
    for (const cloudWork of ["false", 0, null, undefined]) {
      expect(await refusal(rt.request("consent.set", { shop: OWN_SHOP, cloudWork: cloudWork as unknown as boolean })), String(cloudWork)).toBe("invalid_request");
    }
    expect(await rt.request("consent.read", {})).toEqual({ shop: OWN_SHOP, cloudWork: true, at: T0 - 9 * DAY });
  });
});
