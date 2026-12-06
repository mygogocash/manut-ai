// What the app may do for a Mac (item 342, Gate G4 of docs/decisions/2026-12-05-mobile-redesign.md): up to Work, so a phone the
// Mac lets work can start a chat and send to one, and never Terminal or Manage, nor anything that stays on the machine
// (`STAYS_ON_MACHINE`). Before item 342 this floor was Watch and Answer (docs/ios-design.md, question 6); the owner lifted it
// to Work on 5 Dec 2026. The Mac remains the authority for every request: it checks each against the level it gave this
// phone, and asks for the person's passkey where its table says so. This is the app's own floor under that, so a Mac that
// gives Terminal or Manage, or one that gives more than it should, still gets no more than Work without them from the app.
//
// It is one wrapper around the session (`MacLink`), the only road a request takes to the Mac, so the pages stay as they
// are. Going out, a request above the floor is refused here, with the Mac's own words for it (`refused`, `level`), and
// never sent. Coming in, the level the Mac reports is read as the floor at most, so the pages, which draw their controls
// from that level (`MacRemote.may`), offer what the floor allows: the composer where the Mac gives Work, and no terminal
// or management page anywhere. A request the Mac itself refuses (its level, or a passkey a live iPhone cannot give until
// item 243) comes back as the Mac said it, and the page shows that one line; nothing here sends it again another way.
import { STAYS_ON_MACHINE, covers, isGrant, ruleFor, within, type Grant } from "@manut/remote-channel";
import type { MacBackend, MacLink, Message } from "@manut/machine-client";

/** The most the app does for a Mac: Work, with neither Terminal nor Manage. */
export const PHONE_MOST: Grant = Object.freeze({ level: "work", terminal: false, manage: false });

/** The Mac's answer to a request above a device's level (apps/desktop/src/remote/host.ts), which the pages already say
 *  in words (`level`). */
const LEVEL: Message = Object.freeze({ t: "refused", reason: "level" });

/** A grant as the app holds it: as the Mac gave it when it is within the floor, and the floor when it is more (a Mac
 *  giving Work with Terminal is held as Work without it). A grant this build cannot read is held as Watch, which only
 *  looks. */
export function capGrant(grant: Grant): Grant {
  if (!isGrant(grant)) return { level: "watch", terminal: false, manage: false };
  return within(grant, PHONE_MOST) ? grant : { level: grant.level, terminal: false, manage: false };
}

/** Whether the app sends `message` at all: a request the level table knows, which the floor covers, and never one that
 *  stays on the machine, whatever the table says of it. A request about this phone's own record (`revoke` or `set_level`
 *  naming its own device) takes the table's narrower rule for one's own. */
export function phoneMay(message: Message, deviceId: string): boolean {
  const name = typeof message.t === "string" ? message.t : "";
  if (STAYS_ON_MACHINE.has(name)) return false;
  const rule = ruleFor(name, message, message.device === deviceId);
  return rule !== null && covers(PHONE_MOST, rule);
}

/** A status from the Mac with its level read as the app holds it. Anything else passes as it is. */
function capStatus(message: Message): Message;
function capStatus(message: Message | null): Message | null;
function capStatus(message: Message | null): Message | null {
  // A status naming a grant this build cannot read still goes through capGrant, so it is held as Watch and never leaves the
  // previous Work grant standing. A status with no grant at all says nothing about the level, and passes as it is.
  if (!message || message.t !== "status" || message.grant === undefined) return message;
  return { ...message, grant: capGrant(message.grant as Grant) };
}

/** One session to a Mac, with the app's floor under it. `deviceId` is this phone's id with that Mac. */
export function grantFloorLink(link: MacLink, deviceId: string): MacLink {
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
export function grantFloor<B extends MacBackend>(backend: B): B {
  return {
    ...backend,
    connect: async (mac) => {
      const opened = await backend.connect(mac);
      return opened.ok ? { ok: true, link: grantFloorLink(opened.link, mac.deviceId) } : opened;
    },
  };
}
