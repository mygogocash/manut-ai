// Apple's and Android's tools where a word installs an app on a real phone or sends one to a store (item 110,
// docs/phone-simulators.md, "What asks and what does not"). The dial asked for these before, since it did not know `xcrun`
// or `adb` and asks for what it does not know; naming them makes the card say what they do, and going live is in no level
// and never kept as a rule, so no level and no "Always allow in this project" lets one go alone. Each word was read in its
// tool's own help on this Mac (Xcode 27.2's `xcrun --help`, `devicectl help device`, `altool --help` and `notarytool
// --help`; adb 1.0.41's `adb help`). Anything else of these tools, the simulators' own commands among them, is not this
// file's to read, and asks as before.
import { say, sends, v, type Verdict } from "./verdict";

/** xcrun's own options before the tool's name (`xcrun --help`): two take a value, and these do not. `--find` and the
 *  `--show-` options print a path and run no tool, which the dial does not need to know to stay careful. */
const XCRUN_VALUE = new Set(["--sdk", "--toolchain"]);
const XCRUN_FLAGS = new Set(["-v", "--verbose", "-l", "--log", "-n", "--no-cache", "-k", "--kill-cache", "-r", "--run"]);
/** devicectl's options that take a value (`devicectl help`): its overall timeout and the files it writes to. */
const DEVICECTL_VALUE = new Set(["-t", "--timeout", "-j", "--json-output", "-l", "--log-output"]);
/** adb's own options before its command (`adb help`, "global options"). */
const ADB_VALUE = new Set(["-s", "-t", "-H", "-P", "-L", "--one-device"]);
const ADB_FLAGS = new Set(["-a", "-d", "-e", "--exit-on-write-error"]);
/** adb's commands that put an app on a device or take one off it (`adb help`, "app installation"). adb cannot be told from
 *  the words alone whether the device is an emulator or a phone on a cable, so each is read as reaching a phone. */
const ADB_APPS = new Set(["install", "install-multiple", "install-multi-package", "uninstall"]);

const onPhone = (): Verdict => v("live", say("kit.say.phone"));
/** Taking an app off a phone goes live too, and says it removes rather than installs. */
const offPhone = (): Verdict => v("live", say("kit.say.phoneRemove"));

/** The words that are not options, the values of `valued` options stepped over. */
function plain(words: string[], valued: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (valued.has(w)) { i++; continue; }
    if (!w.startsWith("-")) out.push(w);
  }
  return out;
}

/** `devicectl device install app ...` and `devicectl device uninstall app ...`: a real device's apps. */
function devicectl(words: string[]): Verdict | null {
  const [group, action] = plain(words.slice(1), DEVICECTL_VALUE);
  if (group !== "device") return null;
  return action === "install" ? onPhone() : action === "uninstall" ? offPhone() : null;
}

/** altool uploads an app or an asset pack to App Store Connect; `--validate-app` sends the app to Apple to check it. */
function altool(words: string[]): Verdict | null {
  if (words.some((w) => ["--upload-app", "--upload-package", "--upload-asset-pack"].includes(w))) return onPhone();
  return words.includes("--validate-app") ? sends() : null;
}

/** A command of these tools that installs on a real phone or sends an app to a store, or null when it is not one. */
export function phoneTool(name: string, words: string[]): Verdict | null {
  if (name === "xcrun") {
    let i = 1;
    for (; i < words.length && words[i]!.startsWith("-"); i++) {
      if (XCRUN_VALUE.has(words[i]!)) i++;
      else if (!XCRUN_FLAGS.has(words[i]!)) return null;
    }
    const rest = words.slice(i);
    if (rest[0] === "devicectl") return devicectl(rest);
    if (rest[0] === "altool") return altool(rest);
    // notarytool's `submit` sends the archive to Apple's notary service; it publishes nothing.
    if (rest[0] === "notarytool") return plain(rest.slice(1), new Set())[0] === "submit" ? sends() : null;
    return null;
  }
  if (name === "adb") {
    let i = 1;
    for (; i < words.length && words[i]!.startsWith("-"); i++) {
      if (ADB_VALUE.has(words[i]!)) i++;
      else if (!ADB_FLAGS.has(words[i]!)) return null;
    }
    const command = words[i] ?? "";
    return command === "uninstall" ? offPhone() : ADB_APPS.has(command) ? onPhone() : null;
  }
  return null;
}
