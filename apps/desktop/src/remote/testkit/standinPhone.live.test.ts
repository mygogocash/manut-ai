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
// Never printed: the link, any token, any key. The Mac keeps the desktop this run pairs however the run ends, so at the end, finished or
// stopped, the run takes its own pairing off with the protocol's `revoke` for its own device id, which a device may send for itself
// with no passkey, and says whether it did. The id is the one value that is this run's own: the Mac lists the desktop under a name that
// another desktop of the person's has too, and a time at or after the run's start fits a desktop paired meanwhile as well. What the run
// cannot do (it never learned its id, because the Mac confirms it only when the pairing is done; the Mac did not answer; or the process
// was killed) is left to the person, and the rule for that, which rests on a list of the desktops written down before the run, is
// printed with the digits, before anything can fail, and again with a failure to unpair. That a real Mac takes the revoke over the
// relay is to verify on the first run: the request is tested against the real Mac side in memory.
//
//   caffeinate -i env STANDIN_PHONE_LINK='<the link>' pnpm --filter @manut/desktop exec vitest run src/remote/testkit/standinPhone.live.test.ts
//
// Optional: STANDIN_PHONE_TYPING_S (90: how long to wait for the digits to be typed, as seconds), STANDIN_PHONE_HIDE_S (30: the
// time to close the window), STANDIN_PHONE_MARKS ("1,15,60": minutes after that; a short list such as "0.2,0.5" is a dry run of
// the same code).
import { relayUrl } from "@manut/machine-client";
import { describe, expect, it } from "vitest";
import { ANSWER_MS, StandInPhone, renderRows, roadPhone, systemTiming, unpairBefore, unpairReminder, webSocketTo } from "./standinPhone";

const link = process.env.STANDIN_PHONE_LINK ?? "";
const number = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const typingSeconds = number("STANDIN_PHONE_TYPING_S", 90);
const hideSeconds = number("STANDIN_PHONE_HIDE_S", 30);
const marks = (process.env.STANDIN_PHONE_MARKS ?? "1,15,60").split(",").map(Number).filter((m) => Number.isFinite(m) && m > 0);
const say = (text: string) => void process.stdout.write(`${text}\n`);
// Each visit can wait for ready, welcome, list, open, catch-up, and both Allow replies.
const VISIT_MS = 7 * ANSWER_MS;
// Cleanup may connect twice (ready and welcome each time), with a revoke request between them.
const CLEANUP_MS = 5 * ANSWER_MS;
// Pairing and listening for the local address use short waits in addition to the time to type the digits.
const SETUP_AND_MARGIN_MS = 120_000;
const WHOLE_RUN_MS = (typingSeconds + hideSeconds) * 1000 + Math.max(0, ...marks) * 60_000
  + marks.length * VISIT_MS + CLEANUP_MS + SETUP_AND_MARGIN_MS;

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
      // after: a missing confirmation, a failed step or a stop all leave it paired. The run takes its own pairing off at the end (below),
      // and the rule for the person to do it by hand comes with the digits, ahead of anything that can fail, for the cases the run cannot.
      const unpair = unpairReminder();
      let finished = false;
      try {
        const outcome = await phone.pair(
          link,
          async (code) => {
            say(`Type ${code} into the app's pairing box and press Pair. You have ${typingSeconds} seconds.`);
            say(`${unpairBefore()} This run unpairs its own desktop when it ends, and says so. ${unpair}`);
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
        expect(rows.length).toBe(marks.length * 5);
        finished = true;
      } finally {
        // However the run ended, its own pairing is taken off by the id the Mac gave it, by the relay (the way it came in, and the road
        // that does not depend on the local address having been heard). A run that stopped gets a short wait, since the Mac may be why.
        use("relay");
        const left = await new StandInPhone({ phone, open: (ms) => phone.connect(ms) }).unpair(finished ? undefined : 15_000);
        say(left.unpaired ? "This run unpaired its own desktop from the Mac." : `This run could not unpair its own desktop (${left.note}). ${unpair}`);
        if (!finished) say("This run stopped before it was done.");
      }
    },
    WHOLE_RUN_MS,
  );
});
