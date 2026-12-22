// Item 110 (docs/phone-simulators.md, "What asks and what does not"): a command that installs an app on a real phone or sends
// one to a store goes live, so Kit's dial asks for it at every level and no "Always allow in this project" can keep it; one
// that sends an app to Apple without publishing it is read as sending. The rest of those tools, the simulators' own
// commands among them, are read as before: they ask as any program the dial does not know.
import { describe, expect, it } from "vitest";
import { KIT_LEVELS, kitDecide, mayAlwaysAllow } from "@manut/member-grants";
import { readCommand, type Where } from "./command";
import { ON_THIS_MAC } from "./ask";

const root = "/Users/fon/northlight-portal";
const at: Where = { cwd: root, root, home: "/Users/fon", branch: "kit/promptpay-qr" };
const read = (line: string) => readCommand(line, at);

const TO_A_PHONE = [
  "adb install app-debug.apk",
  "adb -s emulator-5554 install -r app-debug.apk",
  "adb -d install-multiple base.apk split.apk",
  "adb -H localhost -P 5037 install-multi-package a.apk b.apk",
  "adb uninstall com.northlight.portal",
  "xcrun devicectl device install app --device 00008120-001A2B3C4D5E6F70 build/Northlight.app",
  "xcrun devicectl --timeout 60 device install app --device phone build/Northlight.app",
  "xcrun devicectl device uninstall app --device phone com.northlight.portal",
  "xcrun altool --upload-app -f build/Northlight.ipa -t ios --apiKey KEY --apiIssuer ISSUER",
  "xcrun altool --upload-package build/Northlight.ipa --apple-id 123",
  "xcrun --sdk iphoneos altool --upload-asset-pack pack.aar --apple-id 123",
  "pnpm test && adb install app-debug.apk",
];

describe("a command that installs on a real phone or sends an app to a store", () => {
  it.each(TO_A_PHONE)("%s goes live and says what it does", (line) => {
    const c = read(line);
    expect(c.action).toBe("live");
    expect(c.rule).toBeNull();
    // taking an app off a phone says it removes; the rest say they install or send to a store
    if (!line.startsWith("pnpm")) expect(c.say).toEqual({ key: /uninstall/.test(line) ? "kit.say.phoneRemove" : "kit.say.phone" });
  });

  it("asks at every level of the dial, and never offers Always allow", () => {
    expect(mayAlwaysAllow("live")).toBe(false);
    for (const line of TO_A_PHONE) {
      const c = read(line);
      for (const level of KIT_LEVELS) {
        // a kept rule that somehow covered it changes nothing either
        for (const alwaysAllowed of [false, true]) {
          expect(kitDecide({ action: c.action, outside: false, alwaysAllowed }, level, ON_THIS_MAC, 0), `${line} at ${level}`).toMatchObject({ answer: "ask", mayAlwaysAllow: false });
        }
      }
    }
  });
});

describe("sending an app to Apple without publishing it", () => {
  it.each(["xcrun notarytool submit build/Northlight.zip --keychain-profile notary --wait", "xcrun altool --validate-app build/Northlight.ipa -t ios"])("%s is read as sending", (line) => {
    expect(read(line)).toMatchObject({ action: "unknown", say: { key: "kit.say.send" }, rule: null });
  });
});

describe("the rest of those tools", () => {
  it.each([
    "xcrun simctl boot 0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9",
    "xcrun simctl install booted build/Northlight.app",
    "xcrun simctl erase all",
    "xcrun devicectl list devices",
    "xcrun devicectl device info details --device phone",
    "xcrun notarytool history",
    "xcrun --find simctl",
    "xcrun --weird devicectl device install app x",
    "adb devices",
    "adb shell input tap 10 10",
    "adb -s emulator-5554 emu kill",
    "adb --unknown install x.apk",
    "emulator -avd Pixel_9 -no-window",
  ])("%s asks as a program the dial does not know, as it did", (line) => {
    const c = read(line);
    expect(c.action).toBe("unknown");
    expect(c.rule).toBeNull();
    for (const level of KIT_LEVELS) expect(kitDecide({ action: c.action, outside: false }, level, ON_THIS_MAC, 0).answer, `${line} at ${level}`).toBe("ask");
  });
});
