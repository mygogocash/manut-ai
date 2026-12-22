// What every voice engine shares (item 81, lifted into this package by item 346a): the languages a person may speak, the
// person's choices (kept in the page's own storage), whether a language may be listened to now or needs the person's yes
// before audio leaves the device, where heard words go in the box, and how an answer is made fit to read aloud. Pure
// helpers, so they are tested without a microphone, on the Mac app, the iPhone app and the web app alike. The words a
// person reads for each of these stay with each app (the desktop's i18n, the phone's and the web's own), since each app
// says them in its own place; this package holds only what is decided.
//
// docs/voice.md says what runs where on the Mac, and what the phone and the web add.

/** The languages a person may speak, as the platforms' speech recognition names them. Thai and English are the two the
 *  owner asked for; US English is the English the Mac and the iPhone recognize by themselves. The shells take no other. */
export const SPOKEN = ["th-TH", "en-US"] as const;
export type Spoken = (typeof SPOKEN)[number];

/** Whether the person let this app use the microphone or speech recognition, as the system keeps it. */
export type Access = "notAsked" | "allowed" | "denied" | "restricted";

/** What this device can do for one language, read without asking the person anything. */
export interface HearStatus {
  lang: string;
  supported: boolean;
  available: boolean;
  onDevice: boolean;
  speech: Access;
  mic: Access;
}

/** Where one recognition runs: on this device; on Apple's servers (the Mac and the iPhone, after the person's yes); or
 *  through the browser's own speech service (the web app at /app/, after the person's yes), which is Apple's in Safari
 *  and Google's in Chrome. */
export type Route = "onDevice" | "apple" | "browser";

/** The person's choice: words are made on this device only, or a language this device cannot recognize by itself may go
 *  to the platform's speech servers. Only "apple" lets audio leave the device, and only the person's yes sets it. The
 *  stored value keeps the desktop's name, "apple", on every platform, so a choice already made on a Mac reads the same;
 *  on the web it is the yes to the browser's service. */
export type Where = "device" | "apple";

export interface VoicePrefs {
  lang: Spoken;
  where: Where;
  /** The voice that reads answers aloud, per spoken language (its id); none: the system's default for it. */
  voices: Partial<Record<Spoken, string>>;
}

/** Thai first: the shops this app is for speak Thai. Nothing leaves the device until the person says yes. */
export const DEFAULT_PREFS: VoicePrefs = { lang: "th-TH", where: "device", voices: {} };

/** The three keys the page keeps, and nothing else: never words, never audio. */
export const PREF_KEYS = { lang: "manut.voice.lang", where: "manut.voice.where", voices: "manut.voice.voices" } as const;

type Store = Pick<Storage, "getItem" | "setItem">;
const browserStore = (): Store | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);

// What a store would not keep (private browsing, a full disk), held per store so the choice lasts until the window
// closes and a consent given once is not asked for again. `NO_STORE` stands for there being no storage at all.
const NO_STORE = {};
const held = new WeakMap<object, VoicePrefs>();

/** The person's voice choices; anything missing or unreadable is the default. A choice the storage refused is read from
 *  memory, so the consent it carried lasts the session. */
export function readPrefs(store: Store | undefined = browserStore()): VoicePrefs {
  return held.get(store ?? NO_STORE) ?? readStoredPrefs(store);
}

/** Only what the storage itself keeps, which is what the next start will have. A settings page reads this back after a
 *  save, since readPrefs would answer a refused choice from memory and the row would say "Saved" for it. */
export function readStoredPrefs(store: Store | undefined = browserStore()): VoicePrefs {
  try {
    const lang = store?.getItem(PREF_KEYS.lang);
    const where = store?.getItem(PREF_KEYS.where);
    const voices: VoicePrefs["voices"] = {};
    const raw = store?.getItem(PREF_KEYS.voices);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const l of SPOKEN) {
          const v = (parsed as Record<string, unknown>)[l];
          if (typeof v === "string" && v) voices[l] = v;
        }
      }
    }
    return {
      lang: SPOKEN.includes(lang as Spoken) ? (lang as Spoken) : DEFAULT_PREFS.lang,
      where: where === "apple" ? "apple" : "device",
      voices,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

// The desktop's lib/changes, kept to the two calls used here, since a package imports nothing from an app.
const listeners = new Set<() => void>();
/** A settings page and the box follow each other's changes in the same window. */
export function onPrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Keep a change of the person's (a language, the yes to the speech servers or taking it back, a voice). */
export function savePrefs(change: Partial<VoicePrefs>, store: Store | undefined = browserStore()): VoicePrefs {
  const next = { ...readPrefs(store), ...change };
  try {
    if (!store) throw new Error("no storage");
    store.setItem(PREF_KEYS.lang, next.lang);
    store.setItem(PREF_KEYS.where, next.where);
    store.setItem(PREF_KEYS.voices, JSON.stringify(next.voices));
    held.delete(store);
  } catch {
    // No storage: the choice holds in memory until the window closes, and readPrefs reads it from there.
    held.set(store ?? NO_STORE, next);
  }
  for (const l of listeners) l();
  return next;
}

/** Puts back the choices that were in force before a settings change the storage refused. `savePrefs` holds a refused choice
 *  in memory so a consent given in the chat box lasts the session; a change made on the settings page that was not kept
 *  must not, or voice would read "Apple when needed" while the page shows "This Mac only" and the person could not take it
 *  back by clicking the shown option (CodeRabbit on #512). */
export function restorePrefs(before: VoicePrefs, store: Store | undefined = browserStore()): VoicePrefs {
  const stored = readStoredPrefs(store);
  const same = stored.lang === before.lang && stored.where === before.where && JSON.stringify(stored.voices) === JSON.stringify(before.voices);
  if (same) held.delete(store ?? NO_STORE);
  else held.set(store ?? NO_STORE, before);
  for (const l of listeners) l();
  return before;
}

/** Why listening cannot start, as the shells and the pages name it. */
export const REFUSALS = ["unsupported", "mic-denied", "speech-denied", "apple-not-allowed", "unavailable", "input", "busy", "not-here", "failed", "nothing"] as const;
export type Refusal = (typeof REFUSALS)[number];

/** What the box does when the microphone or voice mode is pressed: listen (on this device, or off it with the person's
 *  yes), ask the person first, or say why it cannot. Each shell checks the same again before it listens; a permission
 *  never asked is not a refusal, since listening is what shows the system's own prompt. */
export type Plan = { kind: "listen"; apple: boolean } | { kind: "ask" } | { kind: "refuse"; why: Refusal };

export function decide(s: HearStatus, where: Where): Plan {
  if (!s.supported) return { kind: "refuse", why: "unsupported" };
  if (s.mic === "denied" || s.mic === "restricted") return { kind: "refuse", why: "mic-denied" };
  if (s.speech === "denied" || s.speech === "restricted") return { kind: "refuse", why: "speech-denied" };
  // A language this device recognizes by itself always stays on it, whatever the person allowed.
  if (!s.onDevice && where !== "apple") return { kind: "ask" };
  if (!s.available) return { kind: "refuse", why: "unavailable" };
  return { kind: "listen", apple: !s.onDevice };
}

/** A refusal from a shell (a code, or `failed:<domain>:<code>` for the recognizer's own error) as one of ours. */
export function refusalOf(e: unknown): Refusal {
  const code = String(e instanceof Error ? e.message : e).trim();
  return (REFUSALS as readonly string[]).includes(code) ?(code as Refusal) : "failed";
}

/** Whether a refusal can succeed after the user retries (fixing permission, mic, or network). */
export const isRetryableRefusal = (why: Refusal): boolean => why !== "unsupported" && why !== "not-here";

/** The box while the microphone listens: what was typed before it was pressed, then the words heard so far (which the
 *  recognizer revises as it goes, so each update replaces the last), after a space. */
export function withHeard(base: string, heard: string): string {
  const words = heard.trim();
  if (!words) return base;
  if (!base.trim()) return words;
  return /\s$/.test(base) ? base + words : `${base} ${words}`;
}

/** A caret or text selection inside a draft box. */
export interface TextSelection {
  start: number;
  end: number;
}

/** Updated draft text and resulting caret position after inserting dictated speech. */
export interface InsertResult {
  text: string;
  caret: number;
}

/** True for UTF-16 trailing surrogates, Thai combining marks (above/below vowels, tone marks, thanthakhat),
 *  or Thai following vowels (SARA AA 0x0e32, SARA AM 0x0e33) so an insertion boundary never splits a Thai cluster. */
function isCombiningOrTrail(ch: number): boolean {
  return (
    (ch >= 0xdc00 && ch <= 0xdfff) ||
    (ch >= 0x0e31 && ch <= 0x0e3a) ||
    (ch >= 0x0e47 && ch <= 0x0e4e)
  );
}

function safeBoundary(text: string, raw: number): number {
  let idx = Math.max(0, Math.min(text.length, Math.floor(raw)));
  // Advance past any Thai combining marks or trailing surrogate so existing Thai composition stays intact.
  while (idx > 0 && idx < text.length && isCombiningOrTrail(text.charCodeAt(idx))) {
    idx += 1;
  }
  return idx;
}

/** Insert dictated `heard` words into `base` at `selection` (defaulting to the end of `base`), preserving Thai combining
 *  marks, surrounding whitespace, and returning the caret right after the inserted words so the draft remains editable. */
export function insertHeard(base: string, heard: string, selection?: TextSelection | null): InsertResult {
  const rawStart = selection ? selection.start : base.length;
  const rawEnd = selection ? selection.end : rawStart;
  const start = safeBoundary(base, Math.min(rawStart, rawEnd));
  const end = safeBoundary(base, Math.max(rawStart, rawEnd));
  const words = heard.trim();
  if (!words) return { text: base, caret: start };
  if (!base.trim()) return { text: words, caret: words.length };
  const before = base.slice(0, start);
  const after = base.slice(end);
  const needBefore = before.length > 0 && !/\s$/.test(before);
  const needAfter = after.length > 0 && !/^\s/.test(after);
  const prefix = needBefore ? " " : "";
  const suffix = needAfter ? " " : "";
  const text = `${before}${prefix}${words}${suffix}${after}`;
  const caret = before.length + prefix.length + words.length;
  return { text, caret };
}

/** Replaces markdown images (`![alt](url)`) or links (`[label](url)`) with their label in O(n) without regex backtracking. */
function stripMarkdownLinks(s: string, opts: { onlyImages?: boolean; requireLabel?: boolean }): string {
  const { onlyImages = false, requireLabel = false } = opts;
  let out = "";
  let pos = 0;
  let lastEmit = 0;
  while (pos < s.length) {
    const open = s.indexOf("[", pos);
    if (open < 0) break;
    const hasBang = open > 0 && s.charCodeAt(open - 1) === 33 && open - 1 >= lastEmit;
    if (onlyImages && !hasBang) {
      pos = open + 1;
      continue;
    }
    const closeBracket = s.indexOf("]", open + 1);
    if (closeBracket < 0) break;
    if (s.charCodeAt(closeBracket + 1) !== 40) {
      pos = closeBracket + 1;
      continue;
    }
    if (requireLabel && closeBracket === open + 1) {
      pos = closeBracket + 1;
      continue;
    }
    const closeParen = s.indexOf(")", closeBracket + 2);
    if (closeParen < 0) break;
    const matchStart = onlyImages ? open - 1 : open;
    out += s.slice(lastEmit, matchStart) + s.slice(open + 1, closeBracket);
    lastEmit = closeParen + 1;
    pos = lastEmit;
  }
  return lastEmit === 0 ? s : out + s.slice(lastEmit);
}

/** An answer as words to read aloud: the markdown's marks go, a link reads as its text, and code and addresses are left
 *  out (read aloud they are noise; they stay on screen). Lines stay lines, so the voice pauses between them. */
export function speakable(md: string): string {
  const withoutCode = md.replace(/```[\s\S]*?(```|$)/g, "\n");
  const withoutImages = stripMarkdownLinks(withoutCode, { onlyImages: true });
  return stripMarkdownLinks(withoutImages, { requireLabel: true })
    .replace(/<?https?:\/\/[^\s>)]+>?/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, "")
        .replace(/\|/g, " ")
        .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]*?\S)\1/g, "$2")
        .replace(/^[-=:\s]{3,}$/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}

/** Text cut into pieces of at most `max` characters, at a line or a sentence's end where it can, else at a space, so a
 *  long answer is read as several short utterances (one long one can stop half way in a web view). */
export function chunks(text: string, max = 220): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    let rest = line.trim();
    while (rest.length > max) {
      const head = rest.slice(0, max);
      const stop = Math.max(...[". ", "! ", "? ", "。", "！", "？"].map((p) => head.lastIndexOf(p)));
      const space = head.lastIndexOf(" ");
      const at = stop > max / 3 ? stop + 1 : space > max / 3 ? space : max;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}
