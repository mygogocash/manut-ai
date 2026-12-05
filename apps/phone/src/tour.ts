// The tour (items 240, 242 and 330): the app as people get it, driven through the pairing screen and Practice mode with
// the taps a person makes, into the chat the app opens on, its approval sheet, the drawer and the pages it opens, then its
// Live Activity in the Dynamic Island, and a line at each stop for the Simulator script (scripts/ios-sim.mjs --tour) to
// take its screenshot.
// It is in a build only with `VITE_PHONE_TOUR=1`, and it prints through the shell's `spike_report`, which only the
// shell's `spike` feature has: the app people install has neither.
import { invoke } from "@tauri-apps/api/core";
import type { AppStrings } from "../../web/src/app/strings";
import { TABLET } from "@manut/mobile-ui/frame";
import type { PhoneWords } from "./strings";

const say = (line: string) => invoke("spike_report", { line: `MANUT_TOUR ${line}` }).catch(() => undefined);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `find` finds something, or fails naming what it waited for. */
async function until<T>(find: () => T | null | undefined, what: string, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

/** A stop's line, then a pause long enough for the script to see it in the log and take its screenshot. */
async function stop(name: string): Promise<void> {
  await say(`STOP ${name}`);
  await sleep(2_500);
}

function button(within: ParentNode, name: string | RegExp): HTMLButtonElement | undefined {
  return [...within.querySelectorAll("button")].find((b) => {
    const text = b.textContent?.trim() ?? "";
    return typeof name === "string" ? text === name : name.test(text);
  });
}

/** The element a test id names, once it is on the page. */
const byId = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`);

/** Types into a field as the keyboard does, so React hears it: the value through the element's own setter, then `input`. */
function type(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Brings the drawer's rows within reach. A phone slides the drawer over the page, by the menu button; a tablet keeps it open
 *  beside the page (@manut/mobile-ui's frame/hooks.ts `TABLET`, the same query the frame asks), so there is no button to press and no `data-open`
 *  to wait for, and waiting for them is how the iPad's tour failed at its first stop in the drawer. */
export async function openDrawer(root: ParentNode): Promise<void> {
  if (typeof matchMedia === "function" && matchMedia(TABLET).matches) {
    await until(() => byId(root, "phone-drawer"), "the sidebar");
    return;
  }
  (await until(() => byId(root, "phone-menu"), "the menu button")).click();
  await until(() => byId(root, "phone-drawer")?.getAttribute("data-open") === "true", "the drawer open");
}

export async function runTour(root: HTMLElement, s: AppStrings, words: PhoneWords): Promise<void> {
  const m = s.mac;
  const leave = () => root.querySelector<HTMLButtonElement>('[data-testid="phone-leave-practice"]');
  try {
    await say(`START ${location.origin} ${innerWidth}x${innerHeight}`);
    // The page answers every query below even when the app's window is not on screen, so the tour of a blank screen
    // passed (3 Dec 2026, on a Simulator where an app with the same bundle ID had been installed before). The page has a
    // size, and is visible, only once its window is on screen.
    await until(
      () => innerWidth > 0 && innerHeight > 0 && document.visibilityState === "visible",
      "the app's window on screen (on a Simulator that had another app with this bundle ID, uninstall it first)",
    );
    // The first screen of an app with no Mac paired: the code form, and Practice mode offered under it. Reaching it means
    // the vault plugin answered the page's read (an empty Keychain item, so no Mac).
    const offer = await until(() => root.querySelector<HTMLElement>('[data-testid="phone-try"]'), "the pairing screen with Try without a Mac");
    await stop("pairing");
    (await until(() => button(offer, words.tryWithoutMac), "Try without a Mac")).click();
    await until(leave, "Leave practice");
    const field = () => root.querySelector<HTMLInputElement>("#mac-link");
    await until(field, "practice's code form");
    await stop("practice");
    // The field is found again just before typing: React draws a screen after the tap that asked for it returns, so a
    // field found earlier can be one that has since left the page (the live pages' own, at first).
    type(await until(field, "practice's code form"), "practice");
    (await until(() => button(root, m.pair), "Pair")).click();
    await until(() => root.querySelector('[data-testid="mac-digits"]'), "the four digits");
    await stop("digits");
    (await until(() => button(root, m.practiceTypeDigits), "Type them for me")).click();
    (await until(() => button(root, m.makePasskey), "Make a passkey")).click();
    // The app opens on the chat that needs the person, and its approval comes up as a sheet over it (item 330). Nothing
    // is answered: the tour closes the sheet, which is never an answer, and the card waits in the chat.
    await until(() => byId(root, "phone-sheet"), "the approval sheet");
    await stop("sheet");
    (await until(() => byId(root, "phone-sheet-later"), "Answer later")).click();
    await until(() => !byId(root, "phone-sheet") && byId(root, "phone-thread"), "the chat, with its ask waiting");
    await stop("chat");
    // The drawer holds everything else: Manut, Needs you, the chats by day, and More with the Macs. On a tablet it is open
    // beside the page already, and the tour only looks at it.
    await openDrawer(root);
    await stop("drawer");
    (await until(() => byId(root, "phone-row-needs"), "Needs you")).click();
    await until(() => byId(root, "phone-needs-list"), "the chats that need you");
    await stop("needs");
    await openDrawer(root);
    (await until(() => byId(root, "phone-row-more"), "More")).click();
    await until(() => byId(root, "phone-title")?.textContent === words.frame["phone.more"], "the More page");
    await stop("more");
    (await until(leave, "Leave practice")).click();
    await until(() => root.querySelector('[data-testid="phone-try"]'), "the pairing screen again");
    await stop("left");
    // The Live Activity (item 242). No ActivityKit push reaches a Simulator, so the tour asks the push plugin for the
    // app's own activity (`preview`, which only a Simulator build has), and the script brings another app forward, where
    // the Dynamic Island shows it, then this one back.
    const island: readonly (readonly [string, { needsYou: number; working: number }])[] = [
      ["needs-you", { needsYou: 2, working: 1 }],
      ["working", { needsYou: 0, working: 3 }],
    ];
    for (const [name, counts] of island) {
      await invoke("plugin:manut-push|show", { ...counts, preview: true });
      await say(`ISLAND ${name}`);
      await until(() => document.visibilityState === "hidden", "another app in front");
      await until(() => document.visibilityState === "visible", "the app in front again", 60_000);
    }
    await invoke("plugin:manut-push|show", { needsYou: 0, working: 0, preview: true });
  } catch (error) {
    await say(`FAIL ${error instanceof Error ? error.message : String(error)}`);
  }
  await say("DONE");
}
