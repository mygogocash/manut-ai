// Manut AI's free allowance over the connected runtime (item 304b; docs/pilot-api.md, "Buddy's hosted allowance (item 304)"):
// whether it is on for the workspace the switcher shows (`GET /v1/buddy/hosted`), and one message to it
// (`POST /v1/buddy/hosted/chat`), each with that workspace's own owner session, as every other request of the workspace goes.
//
// Rules this module keeps:
// - Owner only. The route spends the workspace's allowance, which is the owner's money, so a workspace the person helps at is
//   refused here with nothing sent (`owner_only`), as the API refuses a helper's session.
// - The workspace is the one shown when the message was sent. It is read once, before anything is sent, and the message goes
//   with that workspace's session even if the switcher moves while it is on its way.
// - Nothing is sent while only a kept read is shown (`live` throws), and a message is never sent again from here: a request
//   that went and got no answer is `unknown`, since the API may have made the call.
// - A read that fails is `unknown`, never "off": the Settings page says it could not tell, rather than that the allowance is
//   closed.
import { decodeHostedStatus, HOSTED_PATH, type HostedStatus } from "../ownKey";
import { HOSTED_CHAT_PATH, type HostedChat, type HostedLink, type HostedReply } from "../hosted";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";

/** What a read of the allowance found: its state, or that it could not be told. */
export type HostedRead = HostedStatus | { on: "unknown" };

/** The workspace a request goes to: the one shown, which the person owns; or why there is none. */
async function ownedShop(link: OwnerLink): Promise<{ shop: string } | { kind: "not_sent" | "no_shop" | "owner_only" }> {
  try {
    link.live();
    const viewed = await link.viewed();
    if (!viewed) return { kind: "no_shop" };
    if (viewed.role !== "owner") return { kind: "owner_only" };
    // The read above may have fallen back to a kept copy: the live state is checked again after the wait, before anything is sent.
    link.live();
    return { shop: viewed.shop };
  } catch {
    // A kept read is shown, or the shop could not be read: nothing was sent.
    return { kind: "not_sent" };
  }
}

/** The answer of a request that went, as a reply. A workspace the person's place in ended is said by the host, and here as
 *  no workspace. */
function replyOf(link: OwnerLink, shop: string, answer: ShopAnswer): HostedReply {
  switch (answer.kind) {
    case "ok": {
      const text = (answer.json as { text?: unknown } | null)?.text;
      return typeof text === "string" ? { kind: "ok", text } : { kind: "unknown" };
    }
    case "refused":
      return { kind: "refused", status: answer.status, code: answer.code };
    case "left":
      link.departed(shop, answer.departure);
      return { kind: "no_shop" };
    case "signed_out":
      return { kind: "signed_out" };
    default:
      return { kind: "unknown" };
  }
}

/** The allowance over `link`. */
export function hostedLink(link: OwnerLink): HostedLink & { status(): Promise<HostedRead> } {
  return {
    async chat(body: HostedChat, signal: AbortSignal): Promise<HostedReply> {
      const at = await ownedShop(link);
      if (!("shop" in at)) {
        if (at.kind === "owner_only") return { kind: "refused", status: 403, code: "owner_only" };
        return at.kind === "no_shop" ? { kind: "no_shop" } : { kind: "refused", status: 0, code: "not_sent" };
      }
      // Stop came while the workspace was read: nothing is sent. The signal also goes down to the request, which checks it again
      // after any session open, the wait this check cannot see.
      if (signal.aborted) return { kind: "refused", status: 0, code: "not_sent" };
      const answer = await link.write(at.shop, HOSTED_CHAT_PATH, { system: body.system, messages: body.messages.map((m) => ({ role: m.role, text: m.text })) }, signal);
      return replyOf(link, at.shop, answer);
    },

    async status(): Promise<HostedRead> {
      const at = await ownedShop(link);
      if (!("shop" in at)) return at.kind === "not_sent" ? { on: "unknown" } : { on: false };
      const answer = await link.read(at.shop, HOSTED_PATH);
      if (answer.kind === "left") {
        link.departed(at.shop, answer.departure);
        return { on: false };
      }
      // A helper's 403 while it is on: the allowance is not this person's to use.
      if (answer.kind === "refused" && answer.code === "owner_only") return { on: false };
      if (answer.kind !== "ok") return { on: "unknown" };
      return decodeHostedStatus(answer.json) ?? { on: "unknown" };
    },
  };
}
