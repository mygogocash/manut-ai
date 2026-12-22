// The app's words (item 240), English first, as every page's are (docs/ios-design.md, question 11). The pages' own words
// are the web app's (packages/mobile-ui/src/strings/app.ts, whose Mac words live in @manut/mobile-ui since item 335b), as they are,
// except the few that speak of a browser, a tab or a page that reloads, which the app is not: those say the same thing for
// the app.
//
// The chat frame's words (item 330: the top bar, the drawer, its pages and the approval's sheet) are the app's four
// dictionaries' `phone` area (apps/desktop/src/i18n/<lang>/phone.ts), as the Live Activity's are their `island` area
// (test/liveWords.test.ts): written once, in English, Japanese, Korean and Chinese. The app shows the English today. The
// frame in @manut/mobile-ui names the keys it reads (`FrameWords`) and may not import the desktop, so this app hands the
// words over; a dictionary that lost a key fails the type check on `frame` below.
import { fill, settingsWordsOf, type FeedWords, type FrameWords, appEn as en, type AppStrings } from "@manut/mobile-ui";
import { mfeed as feedEn } from "../../desktop/src/i18n/en/mfeed";
import { phone as frameEn } from "../../desktop/src/i18n/en/phone";

export { fill, type FrameWords };

const frame: FrameWords = frameEn;
// Home's feed card (item 341e) says each update as the desktop's Manut page does (item 333a): the same four dictionaries' `mfeed`
// area, whose English the app shows today, as it does the frame's.
const feed: FeedWords = feedEn;

export const phoneWords = {
  frame,
  feed,
  // Settings and Search (item 340), from the same area; a dictionary that lost a key fails the type check here.
  settings: settingsWordsOf(frameEn),
  tryWithoutMac: "Try without a Mac",
  tryWithoutMacBody: "See how the app works with a pretend Mac. Nothing leaves this phone, and the pretend Mac is forgotten when you leave practice.",
  leavePractice: "Leave practice",
  practiceOnly: "This copy of the app has no Mac to reach, so it shows practice only.",
  /** What the Face ID sheet says when the app reads its paired Macs. */
  unlockReason: "Unlock the Macs this phone is paired with",
  unlock: "Unlock",
  vaultCancelled: "Your paired Macs stay locked until you unlock them with Face ID or your passcode.",
  vaultLocked: "Unlock this phone, then unlock your paired Macs.",
  unsupportedLink: "This link isn't supported here yet. Open Home or Needs you to check what waits.",
  unsupportedRoute: "This page isn't available here. Return to Home to continue.",
};

export type PhoneWords = typeof phoneWords;

export function phoneStrings(): AppStrings {
  const mac = en.mac;
  return {
    ...en,
    mac: {
      ...mac,
      revokeDevice: "Device id (leave empty for this phone)",
      revokeBody:
        "This machine removes the device and closes its connections. Revoking another device needs its own passkey confirmation. Revoking this phone needs none.",
      revokeEverywhere: "Revoke this phone everywhere",
      revokeEverywhereBody: "Remove this phone from every connected machine? A machine that is offline still lists it until you revoke it there.",
      revokeEverywhereAsked: (asked, missed) =>
        `Asked ${asked === 1 ? "1 machine" : `${asked} machines`} to remove this phone.${missed > 0 ? ` ${missed === 1 ? "1 machine was" : `${missed} machines were`} not connected and still ${missed === 1 ? "lists" : "list"} it.` : ""}`,
      notSeen: "Not seen since the app opened",
      loadFailed: "The paired machines could not be read. Close the app and open it again.",
      // Shown only where the app has no camera reader (item 347b gave the phone one): Practice mode on a Mac, or a web view with no bridge.
      noScanner: "The camera can't be used here. Press Copy link on your Mac and paste it below.",
      failed: {
        ...mac.failed,
        no_passkeys: "This app can't use passkeys yet, so it can't answer for your Mac. Until it can, pair from Manut AI in Safari on this phone.",
      },
      forgetBody:
        "This phone deletes its key for this machine and stops showing its chats. If connected, it also asks the machine to revoke this phone. If offline, unpair it on the machine too. The passkey stays in this phone's passwords until you delete it there.",
      practice: "There is no Mac in practice: paste any text to pair with a pretend one, which is forgotten when you leave practice or close the app.",
    },
  };
}
