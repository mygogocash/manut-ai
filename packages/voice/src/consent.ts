// Before the first listen in a language that would leave the device, the person is asked once (docs/voice.md, "Before
// audio leaves the Mac", which the iPhone and the web app keep as the Mac does; item 346a). The desktop's chat box does
// this in its own view (apps/desktop/src/chat/box/Voice.tsx); the iPhone's and the web's screens (items 337 and 338) call
// `planListen`, which asks through the card they draw, in the language the person speaks, and keeps the yes, so it is
// asked once. "Not now" listens to nothing and keeps nothing, so it is asked again at the next press.
import type { Ears } from "./engine";
import { decide, readPrefs, savePrefs, type Plan, type Spoken } from "./rules";
import { voiceWords, type ConsentWords, type Platform } from "./words";

/** What the press of the microphone or voice mode comes to: listen, say why not, or nothing (the person said not now). */
export type ListenPlan = Exclude<Plan, { kind: "ask" }> | { kind: "notNow" };

type Store = Pick<Storage, "getItem" | "setItem">;

/** Reads what this device can do for `lang`, asks the person first when the audio would leave it and they have not said
 *  yes before, keeps a yes, and says what to do. `ask` draws the card with the words given and resolves with the answer. */
export async function planListen(ears: Ears, lang: Spoken, platform: Platform, ask: (words: ConsentWords) => Promise<boolean>, store?: Store): Promise<ListenPlan> {
  const status = await ears.status(lang);
  const plan = decide(status, readPrefs(store).where);
  if (plan.kind !== "ask") return plan;
  if (!(await ask(voiceWords(lang).consent(platform, lang)))) return { kind: "notNow" };
  const where = savePrefs({ where: "apple" }, store).where;
  return decide(status, where) as ListenPlan;
}
