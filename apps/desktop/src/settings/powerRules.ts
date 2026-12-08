// A member's powers on its page in Settings (item 237m; the redesign's Member board, docs/design/redesign/flows/team.md): what each
// power answers now, which answers the owner can choose, and how a read or a change of them goes, apart from drawing it, so each
// is tested on its own.
//
// The runtime keeps the choice and `decide` in @manut/member-grants reads it as a member would ask; this page only shows it and asks
// the runtime to change it. A write is Asks first or Never, a read stays Allowed (`offeredNow`), and nothing here can make a write
// Allowed.
import { offeredNow, powersOf, standingAnswer, type PowerAnswer } from "@manut/member-grants";
import { t } from "../i18n";
import type { RuntimeAdapter } from "../runtime";
import type { MemberPowers, PowerChoice } from "../runtime/mission";
import { powerWords } from "../runtime/powerWords";

/** One power as the page shows it. */
export interface PowerLine {
  id: string;
  label: string;
  answer: PowerAnswer;
  /** the answers the owner can choose for it today, in the flow's order (Allowed, Asks first, Never), each with whether it may */
  choices: { answer: PowerAnswer; may: boolean }[];
}

const ANSWERS: readonly PowerAnswer[] = ["allowed", "ask", "never"];

/** The member's powers with their answers as `never` says, in the roster's order. A power with no words is left out. */
export function powerLines(member: string, never: readonly string[]): PowerLine[] {
  return powersOf(member).flatMap((c) => {
    const words = powerWords(c.id);
    if (!words) return [];
    const answer: PowerAnswer = never.includes(c.id) ? "never" : standingAnswer(c);
    return [{ id: c.id, label: t(words), answer, choices: ANSWERS.map((a) => ({ answer: a, may: offeredNow(c, a) })) }];
  });
}

/** How the page's read of the powers stands. `hidden`: the runtime keeps no choice (it answered no such op), so the page offers
 *  none. `failed` and an empty list are two states: a read that failed never shows as nothing set to Never. */
export type PowersRead = { kind: "loading" } | { kind: "hidden" } | { kind: "failed" } | { kind: "ready"; never: string[] };

/** What became of one change. `refused`: known to have changed nothing (the runtime said no, or it never left). `unsure`: it went
 *  out and its answer was lost, and the read after it failed too, so nothing is said about whether it changed. */
export type ChangeOutcome = { kind: "done"; never: string[] } | { kind: "refused"; never: string[] | null; message: string } | { kind: "unsure" };

/** The codes of a request that went out and whose answer was lost: what it changed is not known until the powers are read again. */
const LOST = new Set(["disconnected", "unavailable", "offline", "timeout"]);

const shopParam = (shop: string | null): { shop?: string } => (shop ? { shop } : {});

/** Reads the member's powers in `shop`. */
export async function readPowers(client: Pick<RuntimeAdapter, "request">, member: string, shop: string | null): Promise<PowersRead> {
  try {
    const res: MemberPowers = await client.request("team.powers", { member, ...shopParam(shop) });
    return { kind: "ready", never: res.never };
  } catch (e) {
    return (e as { code?: unknown } | null)?.code === "unknown_op" ? { kind: "hidden" } : { kind: "failed" };
  }
}

/** Sets one power to `answer`, once. A refusal is said with the runtime's words. A lost answer is never sent again: the powers are
 *  read once, and what that read says is the outcome; when that read fails too, the outcome is unsure. */
export async function changePower(
  client: Pick<RuntimeAdapter, "request">,
  member: string,
  shop: string | null,
  power: string,
  answer: PowerChoice,
): Promise<ChangeOutcome> {
  try {
    const res = await client.request("team.setPower", { member, power, answer, ...shopParam(shop) });
    return { kind: "done", never: res.never };
  } catch (e) {
    const err = e as { code?: unknown; message?: unknown } | null;
    const message = typeof err?.message === "string" && err.message ? err.message : t("powers.notChanged");
    if (!LOST.has(String(err?.code))) return { kind: "refused", never: null, message };
    const read = await readPowers(client, member, shop);
    if (read.kind !== "ready") return { kind: "unsure" };
    const landed = read.never.includes(power) === (answer === "never");
    return landed ? { kind: "done", never: read.never } : { kind: "refused", never: read.never, message: t("powers.notChanged") };
  }
}
