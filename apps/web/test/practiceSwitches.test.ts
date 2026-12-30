import { describe, expect, it } from "vitest";
import { ApiError } from "../src/api";
import { createFakeApi, lineSignature } from "../src/api/fake";

// Practice mode's switches (Qodo's review of 1 Dec 2026): the console's Switches page says what each switch stops, so in practice
// a switch that is off stops what it stops on the API, with the API's own answers, and the three the sample pilot needs start on.

const NOW = Date.parse("2026-12-01T03:00:00Z");
const tokenOf = (approvalUrl: string) => approvalUrl.slice(approvalUrl.lastIndexOf("/") + 1);

/// A new practice shop connected to LINE, whose customers write through the fake's webhook.
async function connectedShop(api: ReturnType<typeof createFakeApi>) {
  const { tenant } = await api.createShop({ name: "Ruen Kaew", ownerName: "Ploy" });
  const secret = "ruen-kaew-secret";
  const { connectionId } = await api.createLineConnection({ tenant, channelId: "2000000003", channelSecret: secret,
    channelAccessToken: "token" });
  const write = async (text: string) => {
    const body = JSON.stringify({ events: [{ type: "message", webhookEventId: `evt-${text}`, source: { userId: "Ucustomer" },
      message: { type: "text", text } }] });
    return api.deliverLineWebhook(connectionId, body, await lineSignature(secret, body));
  };
  return { tenant, write };
}

describe("practice mode's switches", () => {
  it("start with the pilot's three on, owner messages on LINE on for the practice account, and every other off", async () => {
    const api = createFakeApi({ now: () => NOW });
    expect(await api.getFlags()).toEqual({ officeInbound: true, officeCloud: true, officeExternalWrites: true,
      officeRoutines: false, officeSharing: false, shopFeed: false, artifactLinks: false, skillLinks: false, chatLinks: false, buddyChat: false,
      chatJobs: false, ownerLine: true, stripePayments: false, reports: false });
  });

  it("stop owner messages on LINE while that switch is off, with the API's answers", async () => {
    const api = createFakeApi({ now: () => NOW });
    await api.setFlag("ownerLine", false);
    expect(await api.getOwnerLine()).toMatchObject({ enabled: false });
    await expect(api.createOwnerLinkCode("shop_sabaitea")).rejects.toMatchObject({ status: 403, code: "feature_disabled",
      feature: "ownerLine" });
    await expect(api.retryOwnerCard("shop_northlight", "act_nok")).rejects.toMatchObject({ status: 403,
      code: "feature_disabled", feature: "ownerLine" });
    await api.setFlag("ownerLine", true);
    expect((await api.createOwnerLinkCode("shop_sabaitea")).code).toMatch(/^[0-9]{8}$/);
  });

  it("make no Stripe payment link: refused while its switch is off, and not configured once it is on, as the API with no key", async () => {
    const api = createFakeApi({ now: () => NOW });
    await expect(api.createSubscriptionCheckout("shop_northlight")).rejects.toMatchObject({ status: 403,
      code: "feature_disabled", feature: "stripePayments" });
    await api.setFlag("stripePayments", true);
    // Practice mode has no Stripe to ask, so it never hands out a link that looks like one.
    await expect(api.createSubscriptionCheckout("shop_northlight")).rejects.toMatchObject({ status: 503,
      code: "not_configured", setting: "STRIPE_SECRET_KEY" });
  });

  it("refuse a LINE delivery while Messages in is off, as the API's empty 404, and take it again once it is on", async () => {
    const api = createFakeApi({ now: () => NOW });
    const shop = await connectedShop(api);
    await shop.write("first");
    await api.setFlag("officeInbound", false);
    await expect(shop.write("while off")).rejects.toMatchObject({ status: 404 });
    expect((await api.listMessages(shop.tenant)).map((message) => message.text)).toEqual(["first"]);
    await api.setFlag("officeInbound", true);
    await shop.write("after");
    expect((await api.listMessages(shop.tenant)).map((message) => message.text).sort()).toEqual(["after", "first"]);
  });

  it("propose a reply only while Cloud work and Writes that leave the app are on, naming the switch that is off", async () => {
    const api = createFakeApi({ now: () => NOW, webOrigin: "https://web.test" });
    const shop = await connectedShop(api);
    await shop.write("open tomorrow?");
    const [message] = await api.listMessages(shop.tenant);
    for (const flag of ["officeCloud", "officeExternalWrites"] as const) {
      await api.setFlag(flag, false);
      const refused = await api.proposeReply({ tenant: shop.tenant, messageId: message!.id, text: "Yes" }).catch((e) => e);
      expect(refused).toBeInstanceOf(ApiError);
      expect(refused).toMatchObject({ status: 403, code: "feature_disabled", feature: flag });
      await api.setFlag(flag, true);
    }
    expect((await api.listActions(shop.tenant))).toEqual([]);
    await expect(api.proposeReply({ tenant: shop.tenant, messageId: message!.id, text: "Yes" })).resolves.toBeTruthy();
  });

  it("let an owner decide on a link only as the API does: Cloud work for any decision, Writes that leave the app to approve",
    async () => {
      const api = createFakeApi({ now: () => NOW, webOrigin: "https://web.test" });
      const shop = await connectedShop(api);
      await shop.write("how much?");
      const [message] = await api.listMessages(shop.tenant);
      const reply = await api.proposeReply({ tenant: shop.tenant, messageId: message!.id, text: "฿120" });
      const token = tokenOf(reply.approvalUrl);
      await api.giveConsent(token);
      await api.setFlag("officeExternalWrites", false);
      await expect(api.decide(token, true)).rejects.toMatchObject({ status: 403, code: "feature_disabled",
        feature: "officeExternalWrites" });
      await api.setFlag("officeCloud", false);
      await expect(api.decide(token, false)).rejects.toMatchObject({ status: 403, code: "feature_disabled",
        feature: "officeCloud" });
      // Nothing was decided while the switches were off.
      expect((await api.getApproval(token)).state).toBe("proposed");
      await api.setFlag("officeCloud", true);
      await api.setFlag("officeExternalWrites", true);
      expect((await api.decide(token, true)).state).toBe("dispatching");
    });

  it("start again as practice starts on a reset", async () => {
    const api = createFakeApi({ now: () => NOW });
    await api.setFlag("officeInbound", false);
    await api.setFlag("buddyChat", true);
    api.reset();
    expect(await api.getFlags()).toMatchObject({ officeInbound: true, buddyChat: false });
  });
});
