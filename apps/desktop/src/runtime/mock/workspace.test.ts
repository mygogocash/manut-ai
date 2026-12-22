// Practice's workspace ops (workspace.ts, item 237u) through the in-process runtime as Settings asks for them: a rename shown in
// the switcher until the page is reset, the limit plus one refused, a helped workspace refused as the API refuses a helper, the
// deletion ask refused with `practice` so no link is ever said to be sent, and two pretend devices of the person's own, this one
// kept by Sign out everywhere else.
import { beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { MAX_WORKSPACE_NAME } from "../workspace";
import { MockHost, MockRuntime } from "./index";
import { HELPED_SHOP, OWN_SHOP } from "./shops";

const T0 = 1_800_000_000;

async function open() {
  const host = new MockHost({ now: () => T0 });
  const rt = new MockRuntime(host);
  await rt.connect();
  return { rt, host };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: { code: string }) => e.code);

beforeEach(() => setLang("en"));

describe("Practice's own workspace", () => {
  it("renames the person's own workspace, shown in the switcher until the page is reset", async () => {
    const { rt, host } = await open();
    expect(await rt.request("workspace.rename", { shop: OWN_SHOP, name: " Northlight Studio " })).toEqual({ shop: OWN_SHOP, name: "Northlight Studio" });
    expect((await rt.request("shops.list", {})).shops.find((s) => s.id === OWN_SHOP)?.name).toBe("Northlight Studio");
    host.reset();
    expect((await rt.request("shops.list", {})).shops.find((s) => s.id === OWN_SHOP)?.name).toBe("");
  });

  it("refuses the limit plus one, and a workspace the person helps at", async () => {
    const { rt } = await open();
    expect(await refusal(rt.request("workspace.rename", { shop: OWN_SHOP, name: "a".repeat(MAX_WORKSPACE_NAME + 1) }))).toBe("invalid_name");
    expect(await refusal(rt.request("workspace.rename", { shop: HELPED_SHOP, name: "Mine now" }))).toBe("owner_only");
    expect(await refusal(rt.request("workspace.export", { shop: HELPED_SHOP }))).toBe("owner_only");
    expect(await refusal(rt.request("workspace.askDeletion", { shop: "practice:nowhere" }))).toBe("not_found");
  });

  it("never says a deletion link was sent", async () => {
    const { rt } = await open();
    expect(await refusal(rt.request("workspace.askDeletion", { shop: OWN_SHOP }))).toBe("practice");
  });

  it("gives a copy of the workspace as JSON", async () => {
    const { rt } = await open();
    const copy = await rt.request("workspace.export", { shop: OWN_SHOP });
    expect(copy.shop).toBe(OWN_SHOP);
    expect(JSON.parse(copy.text)).toMatchObject({ tenant: OWN_SHOP, practice: true });
  });

  it("lists this device and a phone, signs the phone out, and refuses this one and one not there", async () => {
    const { rt } = await open();
    const listed = await rt.request("workspace.devices", {});
    expect(listed.devices.map((d) => [d.id, d.current])).toEqual([
      ["practice-own-this", true],
      ["practice-own-phone", false],
    ]);
    expect(await refusal(rt.request("workspace.signOutDevice", { shop: OWN_SHOP, device: "practice-own-this" }))).toBe("this_device");
    expect(await rt.request("workspace.signOutDevice", { shop: OWN_SHOP, device: "practice-own-phone" })).toEqual({ device: "practice-own-phone" });
    expect(await refusal(rt.request("workspace.signOutDevice", { shop: OWN_SHOP, device: "practice-own-phone" }))).toBe("unknown_device");
    expect((await rt.request("workspace.devices", {})).devices.map((d) => d.id)).toEqual(["practice-own-this"]);
  });

  it("signs every other device out and keeps this one", async () => {
    const { rt } = await open();
    expect(await rt.request("workspace.signOutOthers", { shop: OWN_SHOP })).toEqual({ signedOut: 1 });
    expect((await rt.request("workspace.devices", {})).devices.map((d) => d.id)).toEqual(["practice-own-this"]);
    expect(await rt.request("workspace.signOutOthers", { shop: OWN_SHOP })).toEqual({ signedOut: 0 });
  });
});
