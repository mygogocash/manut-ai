// What the app may do for a Mac (docs/ios-design.md, question 6): Watch and Answer, never Work, Terminal or Manage, in
// this first app. The Mac remains the authority for every request (it checks each against the level it gave this
// phone); this is the app's own floor under that, so a level raised on the Mac later, or a Mac that gives more than it
// should, still gets no more than Watch and Answer from the app.
//
// It is one wrapper around the session (`MacLink`), the only road a request takes to the Mac, so the pages stay as
// they are. Going out, a request above Answer is refused here, with the Mac's own words for it (`refused`, `level`),
// and never sent. Coming in, the level the Mac reports is read as Answer at most, so the pages, which draw their
// controls from that level (`MacRemote.may`), offer what Answer allows. The one control they show any paired phone,
// Update all, then lists each Mac as skipped for its level (`updatePlan`) and sends nothing.
import { DEFAULT_GRANT, covers, isGrant, ruleFor, within, type Grant } from "@manut/remote-channel";
import type { MacBackend, MacLink, Message } from "@manut/machine-client";

/** The most the app does for a Mac: Answer, with neither Terminal nor Manage. It is the grant every new pairing gets. */
export const PHONE_MOST: Grant = DEFAULT_GRANT;

/** The Mac's answer to a request above a device's level (apps/desktop/src/remote/host.ts), which the pages already say
 *  in words (`level`). */
const LEVEL: Message = Object.freeze({ t: "refused", reason: "level" });

/** A grant as the app holds it: as the Mac gave it when it is within Watch and Answer, and Answer when it is more. */
export function capGrant(grant: Grant): Grant {
  return within(grant, PHONE_MOST) ? grant : PHONE_MOST;
}

/** Whether the app sends `message` at all: a request the level table knows, which Answer covers. A request about this
 *  phone's own record (`revoke` or `set_level` naming its own device) takes the table's narrower rule for one's own. */
export function phoneMay(message: Message, deviceId: string): boolean {
  const name = typeof message.t === "string" ? message.t : "";
  const rule = ruleFor(name, message, message.device === deviceId);
  return rule !== null && covers(PHONE_MOST, rule);
}

/** A status from the Mac with its level read as the app holds it. Anything else passes as it is. */
function capStatus(message: Message): Message;
function capStatus(message: Message | null): Message | null;
function capStatus(message: Message | null): Message | null {
  if (!message || message.t !== "status" || !isGrant(message.grant)) return message;
  return { ...message, grant: capGrant(message.grant) };
}

/** One session to a Mac, with the app's floor under it. `deviceId` is this phone's id with that Mac. */
export function answerOnlyLink(link: MacLink, deviceId: string): MacLink {
  const capped: MacLink = {
    // The client reads a link with no road as one on no road yet (remote.ts, `link.road ?? null`); so does this.
    get road() {
      return link.road ?? null;
    },
    request: async (message, ms) => (phoneMay(message, deviceId) ? capStatus(await link.request(message, ms)) : LEVEL),
    close: () => link.close(),
    onEvent: null,
    onEnd: null,
    onRoad: null,
  };
  // The pages set their listeners on the link they were given; the Mac's events reach them through the floor.
  link.onEvent = (message) => capped.onEvent?.(capStatus(message));
  link.onEnd = (end) => capped.onEnd?.(end);
  link.onRoad = (road) => capped.onRoad?.(road);
  return capped;
}

/** A backend whose every session has the app's floor under it: the live one and Practice mode's alike, so practice
 *  shows what the app really does. */
export function answerOnly<B extends MacBackend>(backend: B): B {
  return {
    ...backend,
    connect: async (mac) => {
      const opened = await backend.connect(mac);
      return opened.ok ? { ok: true, link: answerOnlyLink(opened.link, mac.deviceId) } : opened;
    },
  };
}
