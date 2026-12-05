// What the desktop adds to @manut/voice (voice.ts): the refusals and the route in the words of its four dictionaries, and
// what the page's voice code keeps and reaches. The decisions themselves, the person's choices, the words in the box and
// an answer read aloud are tested with the package (packages/voice/test/rules.test.ts), where item 346a moved them.
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { decide, refusalText, routeText, type HearStatus } from "./voice";

afterEach(() => setLang("en"));

const status = (over: Partial<HearStatus> = {}): HearStatus => ({ lang: "th-TH", supported: true, available: true, onDevice: false, speech: "notAsked", mic: "notAsked", ...over });

describe("the desktop's words for voice", () => {
  it("says how to turn a permission back on, naming the language", () => {
    expect(decide(status({ onDevice: true, mic: "denied" }), "device")).toEqual({ kind: "refuse", why: "mic-denied" });
    expect(refusalText("mic-denied", "th-TH")).toContain("System Settings");
    expect(refusalText("unsupported", "th-TH")).toContain("Thai");
  });

  it("has words for every refusal in every language", () => {
    for (const l of LANGS) {
      setLang(l);
      for (const why of ["unsupported", "mic-denied", "speech-denied", "apple-not-allowed", "unavailable", "input", "busy", "not-here", "failed", "nothing"] as const) {
        expect(refusalText(why, "th-TH").length, `${l} ${why}`).toBeGreaterThan(5);
      }
    }
    setLang("en");
    expect(t("voice.lang.th")).toContain("ไทย");
  });

  it("says where a recognition runs", () => {
    expect(routeText("onDevice")).toBe("on this Mac");
    expect(routeText("apple")).toBe("through Apple's servers");
  });
});

describe("what the page's voice code keeps", () => {
  it("logs nothing, and reaches the shell only to read, listen and stop", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
    const files = ["voice/voice.ts", "voice/engine.ts", "chat/box/Voice.tsx", "settings/VoicePage.tsx"];
    for (const f of files) expect(src(f), f).not.toMatch(/console\.|indexedDB|sessionStorage|\bfetch\(|localStorage/);
    const engine = src("voice/engine.ts");
    expect([...engine.matchAll(/invoke(?:<[^>]*>)?\("([\w_]+)"/g)].map((m) => m[1]).sort()).toEqual(["voice_listen", "voice_status", "voice_stop", "voice_stop"]);
    // what is kept in this computer's storage is the package's three choices alone (packages/voice/test/boundary.test.ts)
    expect(src("voice/voice.ts")).toContain('from "@manut/voice"');
  });
});
