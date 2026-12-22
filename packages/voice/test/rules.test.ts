// What the microphone and voice mode share (rules.ts, lifted from the desktop's voice.ts with its tests by item 346a): the
// person's choices and where they are kept, when listening may start and when the person's yes to Apple comes first, the
// words in the box, and an answer made fit to read aloud. The refusals' words stay in the desktop's own test, with its
// dictionaries (apps/desktop/src/voice/voice.test.ts).
import { describe, expect, it, vi } from "vitest";
import { chunks, decide, DEFAULT_PREFS, insertHeard, onPrefs, readPrefs, readStoredPrefs, refusalOf, REFUSALS, restorePrefs, savePrefs, speakable, SPOKEN, withHeard, type HearStatus } from "../src/rules";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const status = (over: Partial<HearStatus> = {}): HearStatus => ({ lang: "th-TH", supported: true, available: true, onDevice: false, speech: "notAsked", mic: "notAsked", ...over });

describe("the person's voice choices", () => {
  it("start on Thai, on this Mac only, with the Mac's default voices", () => {
    expect(SPOKEN).toEqual(["th-TH", "en-US"]);
    expect(readPrefs(memory())).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS).toEqual({ lang: "th-TH", where: "device", voices: {} });
  });

  it("keep a language, the yes to Apple and a voice, and read anything else as the default", () => {
    const store = memory();
    const heard = vi.fn();
    const off = onPrefs(heard);
    savePrefs({ lang: "en-US" }, store);
    savePrefs({ where: "apple", voices: { "th-TH": "com.apple.voice.compact.th-TH.Kanya" } }, store);
    expect(readPrefs(store)).toEqual({ lang: "en-US", where: "apple", voices: { "th-TH": "com.apple.voice.compact.th-TH.Kanya" } });
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    // a language the shell does not take, an unknown choice, a broken voice list
    store.m.set("manut.voice.lang", "fr-FR");
    store.m.set("manut.voice.where", "cloud");
    store.m.set("manut.voice.voices", "{not json");
    expect(readPrefs(store)).toEqual(DEFAULT_PREFS);
    store.m.set("manut.voice.voices", JSON.stringify({ "th-TH": 3, "en-US": "Samantha", "fr-FR": "x" }));
    expect(readPrefs(store).voices).toEqual({ "en-US": "Samantha" });
    // no storage at all: the defaults, and saving does not throw
    const broken = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
    expect(readPrefs(broken)).toEqual(DEFAULT_PREFS);
    expect(() => savePrefs({ lang: "en-US" }, broken)).not.toThrow();
  });

  it("keeps a choice for the window when the storage refuses it, so consent is asked once", () => {
    const refusing = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    savePrefs({ where: "apple" }, refusing);
    expect(readPrefs(refusing).where).toBe("apple");
    savePrefs({ lang: "en-US" }, refusing);
    expect(readPrefs(refusing)).toMatchObject({ lang: "en-US", where: "apple" });
    // The storage itself kept nothing, which a settings page needs to know to say it could not save.
    expect(readStoredPrefs(refusing)).toEqual(DEFAULT_PREFS);
    // another store is not touched by it
    expect(readPrefs({ getItem: () => null, setItem: () => undefined })).toEqual(DEFAULT_PREFS);
  });

  it("puts back what was in force when a settings change the storage refused is rolled back (CodeRabbit on #512)", () => {
    const refusing = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    const before = readPrefs(refusing);
    savePrefs({ where: "apple" }, refusing);
    expect(readPrefs(refusing).where).toBe("apple");
    restorePrefs(before, refusing);
    expect(readPrefs(refusing)).toEqual(DEFAULT_PREFS);
    // A consent held from before the change stays in force: only the refused change goes.
    savePrefs({ where: "apple" }, refusing);
    const consent = readPrefs(refusing);
    savePrefs({ lang: "en-US" }, refusing);
    restorePrefs(consent, refusing);
    expect(readPrefs(refusing)).toMatchObject({ lang: "th-TH", where: "apple" });
  });
});

describe("when listening may start", () => {
  it("listens on this Mac for a language it recognizes by itself, whatever the person allowed", () => {
    expect(decide(status({ lang: "en-US", onDevice: true }), "device")).toEqual({ kind: "listen", apple: false });
    expect(decide(status({ lang: "en-US", onDevice: true }), "apple")).toEqual({ kind: "listen", apple: false });
  });

  it("asks the person before a language goes to Apple's servers, and goes there only after the yes", () => {
    expect(decide(status(), "device")).toEqual({ kind: "ask" });
    expect(decide(status(), "apple")).toEqual({ kind: "listen", apple: true });
    // the yes comes before the network: offline, Thai still asks first, then says it cannot now
    expect(decide(status({ available: false }), "device")).toEqual({ kind: "ask" });
    expect(decide(status({ available: false }), "apple")).toEqual({ kind: "refuse", why: "unavailable" });
  });

  it("lets macOS ask for a permission never asked, and says how to turn one back on", () => {
    expect(decide(status({ onDevice: true, mic: "notAsked", speech: "notAsked" }), "device").kind).toBe("listen");
    expect(decide(status({ onDevice: true, mic: "denied" }), "device")).toEqual({ kind: "refuse", why: "mic-denied" });
    expect(decide(status({ onDevice: true, mic: "restricted" }), "device")).toEqual({ kind: "refuse", why: "mic-denied" });
    expect(decide(status({ onDevice: true, speech: "denied" }), "device")).toEqual({ kind: "refuse", why: "speech-denied" });
    expect(decide(status({ supported: false }), "apple")).toEqual({ kind: "refuse", why: "unsupported" });
  });

  it("reads the shell's refusals, and any error of the recognizer as one that says it stopped", () => {
    for (const code of ["apple-not-allowed", "mic-denied", "busy", "input", "not-here"]) expect(refusalOf(code)).toBe(code);
    expect(refusalOf("failed:kAFAssistantErrorDomain:1110")).toBe("failed");
    expect(refusalOf(new Error("anything else"))).toBe("failed");
    expect(refusalOf("failed")).toBe("failed");
    // every code a shell may send is one of ours, so each has words in each app
    expect(REFUSALS).toEqual(["unsupported", "mic-denied", "speech-denied", "apple-not-allowed", "unavailable", "input", "busy", "not-here", "failed", "nothing"]);
  });
});

describe("the words heard in the box", () => {
  it("go after what was typed, and each update replaces the last", () => {
    expect(withHeard("", "สวัสดี")).toBe("สวัสดี");
    expect(withHeard("Ask Pim", "about the order")).toBe("Ask Pim about the order");
    expect(withHeard("Ask Pim ", "about")).toBe("Ask Pim about");
    expect(withHeard("Ask Pim", "  ")).toBe("Ask Pim");
    expect(withHeard("  ", "hello")).toBe("hello");
  });

  it("inserts Thai dictation at the cursor or selection while keeping Thai tone marks and spacing intact (#1151)", () => {
    // Mid-text insertion in existing Thai draft: inserts cleanly between existing segments with caret after inserted words
    const base = "ลูกค้าชื่อ ราคา 350 บาท";
    const at = "ลูกค้าชื่อ ".length;
    const inserted = insertHeard(base, "คุณสมชาย", { start: at, end: at });
    expect(inserted.text).toBe("ลูกค้าชื่อ คุณสมชาย ราคา 350 บาท");
    expect(inserted.caret).toBe("ลูกค้าชื่อ คุณสมชาย".length);

    // Replacing a selected price/name in Thai text
    const priceStart = base.indexOf("350");
    const replaced = insertHeard(base, "สี่ร้อยห้าสิบ", { start: priceStart, end: priceStart + 3 });
    expect(replaced.text).toBe("ลูกค้าชื่อ ราคา สี่ร้อยห้าสิบ บาท");
    expect(replaced.caret).toBe("ลูกค้าชื่อ ราคา สี่ร้อยห้าสิบ".length);

    // Boundary falling before a Thai combining mark (tone/vowel) advances past the cluster so Thai composition is never split
    const cluster = "ก้า"; // ก + ้ + า
    const midCluster = insertHeard(cluster, "ใหม่", { start: 1, end: 1 });
    expect(midCluster.text).toBe("ก้า ใหม่");

    // Empty/whitespace heard leaves base untouched at original caret
    expect(insertHeard(base, "   ", { start: at, end: at })).toEqual({ text: base, caret: at });

    // Omitted selection appends at end, matching withHeard
    expect(insertHeard("ส่งให้", "วันนี้")).toEqual({ text: "ส่งให้ วันนี้", caret: "ส่งให้ วันนี้".length });
  });
});

describe("an answer read aloud", () => {
  it("reads the words and leaves out marks, code and addresses", () => {
    const md = [
      "## Today's orders",
      "",
      "You have **3 new orders** and _one_ is late. See [the list](https://example.com/orders).",
      "- Order 1: `#1043`",
      "1. Pack it",
      "> Kit says hi",
      "```ts",
      "const x = 1;",
      "```",
      "Details at https://shop.example.com/x",
      "| a | b |",
      "| --- | --- |",
    ].join("\n");
    expect(speakable(md)).toBe(["Today's orders", "You have 3 new orders and one is late. See the list.", "Order 1: #1043", "Pack it", "Kit says hi", "Details at", "a b"].join("\n"));
    expect(speakable("```\nonly code\n```")).toBe("");
    expect(speakable("วันนี้มี **3** ออเดอร์")).toBe("วันนี้มี 3 ออเดอร์");
  });

  it("cuts a long answer into short pieces at a sentence or a space, losing nothing", () => {
    const long = `${"The order is packed. ".repeat(20)}Done`;
    const parts = chunks(long, 100);
    expect(parts.length).toBeGreaterThan(4);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(100);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(long.trim().replace(/\s+/g, " "));
    // Thai has no full stops: it is cut at a space; a word longer than the limit is cut where it must be
    const thai = "สวัสดีค่ะ ".repeat(40).trim();
    for (const p of chunks(thai, 50)) expect(p.length).toBeLessThanOrEqual(50);
    expect(chunks("x".repeat(120), 50).map((p) => p.length)).toEqual([50, 50, 20]);
    expect(chunks("one\n\ntwo")).toEqual(["one", "two"]);
  });

  /** How long the three 50k-character inputs below may take together, in milliseconds. */
  const LINEAR_BUDGET_MS = 250;

  it("handles 50k unclosed markdown link/image brackets and repeated empty labels in linear time without ReDoS", () => {
    speakable("![alt](https://example.com) [text](https://example.com)");
    const evilLinks = `${"[".repeat(50_000)}!`;
    const evilImages = `${"![".repeat(25_000)}!`;
    const evilEmptyLabels = `${"[](x".repeat(25_000)})`;
    const t0 = performance.now();
    expect(speakable(evilLinks)).toBe(evilLinks);
    expect(speakable(evilImages)).toBe(evilImages);
    expect(speakable(evilEmptyLabels)).toBe(evilEmptyLabels);
    // The budget is far above a linear scan (a few milliseconds) and far below the old backtracking regexes, which took
    // 1.8 seconds on these inputs. 25 ms failed on a busy CI runner at 27.6 ms (9 Dec 2026) with the linear code in place.
    expect(performance.now() - t0).toBeLessThan(LINEAR_BUDGET_MS);
    expect(speakable("See [](ignored) and [the list](https://example.com/orders)")).toBe("See [](ignored) and the list");
  });
});
