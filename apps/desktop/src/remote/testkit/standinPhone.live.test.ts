// The stand-in phone against a built app, for item 212's steps (docs/session-core-rust.md, "Row 212's steps", the phone's steps).
// It is skipped unless STANDIN_PHONE_LINK is set, so no run of the suite ever dials anything.
//
// NOT YET RUN AGAINST A BUILT APP: the helper that wrote it may not open the app's window, so every piece it is made of is held by
// `standinPhone.test.ts` against the real Mac side in memory, and what only a built app can show is to verify on the first run:
// the relay's and the door's real sockets, the wait for the person's four digits, and the address the Mac tells.
//
// What it does, with the app's window open, "Reach this Mac from your phone" on and "Reach this machine over the local network" on
// (Settings, Sharing and access), and the stand-in agent's chats waiting on asks (the steps say how many):
//   1. pairs as a desktop through the relay with the link the person copies from "Pair a phone" with "Copy link" (a link is good for
//      two minutes), and prints the four digits for the person to type into the app before pressing "Pair";
//   2. hears the Mac's local address inside the opened channel, as a paired desktop does, and closes that session;
//   3. prints when to close the app's window, waits a few seconds for it, then comes by the local door at each mark, every time with
//      a new session, and prints the table of numbers.
// Never printed: the link, any token, any key. After the run, "Unpair" the desktop it left, in the same page: the Mac keeps it however
// the run ends, so the reminder is printed with the digits, before anything can fail, as well as at the end, and it says when the run
// began because the Mac lists the desktop under a name that another desktop of the person's has too. A run could unpair itself
// with the protocol's `revoke` request, which a device may send for its own pairing with no passkey, but it learns its device id only
// once the Mac confirms, so a run that stops before that would still leave one: the reminder covers every case, and the request does
// not, so it is left out of a run that no helper can try against a built app.
//
//   caffeinate -i env STANDIN_PHONE_LINK='<the link>' pnpm --filter @manut/desktop exec vitest run src/remote/testkit/standinPhone.live.test.ts
//
// Optional: STANDIN_PHONE_TYPING_S (90: how long to wait for the digits to be typed, as seconds), STANDIN_PHONE_HIDE_S (30: the
// time to close the window), STANDIN_PHONE_MARKS ("1,15,60": minutes after that; a short list such as "0.2,0.5" is a dry run of
// the same code).
import { relayUrl } from "@manut/machine-client";
import { describe, expect, it } from "vitest";
import { StandInPhone, renderRows, roadPhone, systemTiming, unpairReminder, webSocketTo } from "./standinPhone";

const link = process.env.STANDIN_PHONE_LINK ?? "";
const number = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const typingSeconds = number("STANDIN_PHONE_TYPING_S", 90);
const hideSeconds = number("STANDIN_PHONE_HIDE_S", 30);
const marks = (process.env.STANDIN_PHONE_MARKS ?? "1,15,60").split(",").map(Number).filter((m) => Number.isFinite(m) && m > 0);
const say = (text: string) => void process.stdout.write(`${text}\n`);
// the whole run, and a margin: the typing, the hiding, the last mark, and the visit at it
const WHOLE_RUN_MS = (typingSeconds + hideSeconds + 120) * 1000 + (Math.max(0, ...marks) + 10) * 60_000;

describe.skipIf(link === "")("the stand-in phone against a built app", () => {
  it(
    "pairs as a desktop, finds the local door, and times a phone's moves with the window hidden for each mark",
    async () => {
      const origin = new URL(link.split("#")[0]!).origin;
      const rp = { id: new URL(origin).hostname, origin };
      let address = "";
      const { phone, use } = roadPhone({
        relay: (hostId) => webSocketTo(relayUrl(origin, hostId)!),
        local: (hostId) => webSocketTo(`ws://${address}/relay/v1/hosts/${hostId}/phone`),
      });

      // The Mac keeps this desktop from the moment the digits are accepted, before it confirms to this run and whatever comes of the run
      // after: a missing confirmation, a failed step or a stop all leave it paired. So the reminder comes with the digits, ahead of
      // anything that can fail, and again if the run stops early, and not only at the end. It carries the time the run began, so the
      // entry can be told from another desktop's, which the Mac lists under the same name.
      const unpair = unpairReminder(new Date());
      let finished = false;
      try {
        const outcome = await phone.pair(
          link,
          async (code) => {
            say(`Type ${code} into the app's pairing box and press Pair. You have ${typingSeconds} seconds.`);
            say(`However this run ends, even if it stops early: ${unpair}`);
          },
          { rp, grantWaitMs: typingSeconds * 1000 },
        );
        expect(outcome).toBe("paired");

        // The Mac tells a paired desktop where its local door listens, inside the channel and nowhere else
        const first = await phone.connect();
        const [road] = await first.roadsHeard(1, 15_000);
        first.close();
        const local = road?.local;
        if (!Array.isArray(local) || local.length === 0) throw new Error("The local road is off: turn on Reach this machine over the local network in Settings, Sharing and access, then run this again");
        // an IPv4 address when there is one: a name with a zone (`%5`) is not a URL the runtime's WebSocket takes
        address = String(local.find((a) => typeof a === "string" && !a.startsWith("[")) ?? local[0]);
        use("local");

        say(`Close the app's window now. The visits start counting in ${hideSeconds} seconds, and come at ${marks.join(", ")} minutes after that.`);
        await systemTiming.wait(hideSeconds * 1000);
        const rows = await new StandInPhone({ phone, open: (ms) => phone.connect(ms) }).sweep(marks);
        say(renderRows(rows));
        say(`Done. ${unpair}`);
        expect(rows.length).toBe(marks.length * 5);
        finished = true;
      } finally {
        if (!finished) say(`This run stopped before it was done. ${unpair}`);
      }
    },
    WHOLE_RUN_MS,
  );
});
