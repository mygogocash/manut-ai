// The Live Activity's words (item 242): the app's five dictionaries (apps/desktop/src/i18n/<lang>/island.ts) are the one
// source, and this test writes them into the Localizable.strings the widget extension and the app both carry
// (src-tauri/gen/apple/LiveWords), then holds every word the widget names, the relay's start alert and the activity's
// type name to them. Run it with UPDATE_LIVE_WORDS=1 after changing a word; without it, it fails while a file differs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { island as en } from "../../desktop/src/i18n/en/island";
import { island as ja } from "../../desktop/src/i18n/ja/island";
import { island as ko } from "../../desktop/src/i18n/ko/island";
import { island as th } from "../../desktop/src/i18n/th/island";
import { island as zh } from "../../desktop/src/i18n/zh/island";

// From the module's own path as a string: jsdom puts its own `URL` in place of Node's, which `fileURLToPath` refuses.
const PHONE = join(dirname(fileURLToPath(import.meta.url)), "..");
const APPLE = join(PHONE, "src-tauri/gen/apple");
const CORE = join(PHONE, "src-tauri/push/core/Sources/PushCore");
const APNS = join(PHONE, "../api/src/apns.ts");

type Words = Record<keyof typeof en, string>;
/** Each dictionary with the folder iOS reads it from: Simplified Chinese is `zh-Hans`, as the dictionary is. */
const LANGUAGES: readonly (readonly [string, Words])[] = [
  ["en", en],
  ["th", th],
  ["ja", ja],
  ["ko", ko],
  ["zh-Hans", zh],
];

/** The words the widget names (PushCore's `LivePresentation.Word`), read from its source. */
function widgetKeys(): string[] {
  const source = readFileSync(join(CORE, "LivePresentation.swift"), "utf8");
  return [...source.matchAll(/case \w+ = "(island\.\w+)"/g)].map((m) => m[1] ?? "");
}

const quote = (text: string) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;

/** One language's file. The relay's start alert names its lines by their English words (`loc-key`), as Apple's own
 *  example does, so a phone missing a language still shows English rather than a key. */
function stringsFile(words: Words): string {
  const lines = [
    "/* Written by apps/phone/test/liveWords.test.ts from apps/desktop/src/i18n/<lang>/island.ts (item 242). Change the",
    "   dictionary, then run that test with UPDATE_LIVE_WORDS=1. */",
    "",
    "/* The widget's words (PushCore's LivePresentation.Word). */",
    ...widgetKeys().map((key) => `${quote(key)} = ${quote(words[key as keyof Words])};`),
    "",
    "/* The relay's start alert (apps/api/src/apns.ts, LIVE_ALERT_KEYS), keyed by its English line. */",
    `${quote(en["island.alertNeedsYou"])} = ${quote(words["island.alertNeedsYou"])};`,
    `${quote(en["island.alertWorking"])} = ${quote(words["island.alertWorking"])};`,
    "",
  ];
  return lines.join("\n");
}

describe("the Live Activity's words (item 242)", () => {
  it("names only words every dictionary has", () => {
    const keys = widgetKeys();
    expect(keys).toEqual(["island.needsYou", "island.workingShort", "island.working", "island.done", "island.stale"]);
    for (const [, words] of LANGUAGES) {
      for (const key of keys) expect(words[key as keyof Words]?.trim(), key).toBeTruthy();
    }
  });

  it("writes each language's Localizable.strings from its dictionary", () => {
    const update = process.env.UPDATE_LIVE_WORDS === "1";
    const stale: string[] = [];
    for (const [folder, words] of LANGUAGES) {
      const file = join(APPLE, "LiveWords", `${folder}.lproj`, "Localizable.strings");
      const want = stringsFile(words);
      if (update) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, want);
      } else if (!existsSync(file) || readFileSync(file, "utf8") !== want) {
        stale.push(folder);
      }
    }
    expect(stale, "run this test with UPDATE_LIVE_WORDS=1 to write them").toEqual([]);
  });

  it("holds the relay's names to the app's", () => {
    // The start push names the activity's type and its alert's lines; iOS matches both against the app's own.
    const apns = readFileSync(APNS, "utf8");
    const swift = readFileSync(join(CORE, "LiveState.swift"), "utf8");
    const typeName = /ACTIVITY_ATTRIBUTES_TYPE = "(\w+)"/.exec(apns)?.[1];
    expect(typeName).toBe("ManutActivityAttributes");
    expect(swift).toContain(`public struct ${typeName}: ActivityAttributes`);
    const alerts = /LIVE_ALERT_KEYS[^{]*\{([^}]*)\}/.exec(apns)?.[1] ?? "";
    expect(alerts).toContain(`needs_you: ${quote(en["island.alertNeedsYou"])}`);
    expect(alerts).toContain(`working: ${quote(en["island.alertWorking"])}`);
  });

  it("puts the words in the app and in the widget extension, whose versions match", () => {
    const project = readFileSync(join(APPLE, "project.yml"), "utf8");
    // A target's block: from its name to the next line indented as little.
    const target = (name: string) => project.slice(project.indexOf(`\n  ${name}:`) + 1).split(/\n {2}\S/)[0] ?? "";
    const app = target("manut-phone_iOS");
    const widget = target("ManutActivity");
    for (const part of [app, widget]) expect(part).toContain("- path: LiveWords");
    expect(widget).toContain("PRODUCT_BUNDLE_IDENTIFIER: co.gogocash.gogocode.liveactivity");
    expect(app).toContain("NSSupportsLiveActivities: true");
    // App Store Connect refuses an extension whose version is not its app's.
    const version = (part: string) => [/CFBundleShortVersionString: (\S+)/.exec(part)?.[1], /CFBundleVersion: (\S+)/.exec(part)?.[1]];
    expect(version(widget)).toEqual(version(app));
    expect(version(app)[0]).toBeTruthy();
  });
});
