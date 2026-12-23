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
import {
  appEn as en,
  appTh as th,
  fill,
  settingsWordsOf,
  type AppStrings,
  type FeedWords,
  type FrameWords,
  type MobileLang,
} from "@manut/mobile-ui";
import { mfeed as feedEn } from "../../desktop/src/i18n/en/mfeed";
import { phone as frameEn } from "../../desktop/src/i18n/en/phone";
import { mfeed as feedTh } from "../../desktop/src/i18n/th/mfeed";
import { phone as frameTh } from "../../desktop/src/i18n/th/phone";

export { fill, type FrameWords };

const frame: FrameWords = frameEn;
const frameThai: FrameWords = frameTh;
// Home's feed card (item 341e) says each update as the desktop's Manut page does (item 333a): the same dictionaries' `mfeed`
// area, in English and Thai.
const feed: FeedWords = feedEn;
const feedThai: FeedWords = feedTh;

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

export const phoneWordsTh: PhoneWords = {
  frame: frameThai,
  feed: feedThai,
  settings: settingsWordsOf(frameTh),
  tryWithoutMac: "ลองใช้งานโดยไม่ต้องมี Mac",
  tryWithoutMacBody: "ดูการทำงานของแอปด้วย Mac จำลอง ไม่มีข้อมูลออกจากมือถือเครื่องนี้ และ Mac จำลองจะถูกลบเมื่อออกจากโหมดฝึกใช้งาน",
  leavePractice: "ออกจากโหมดฝึกใช้งาน",
  practiceOnly: "แอปชุดนี้ไม่มี Mac ให้เชื่อมต่อ จึงแสดงได้เฉพาะโหมดฝึกใช้งานเท่านั้น",
  unlockReason: "ปลดล็อก Mac ที่จับคู่กับมือถือเครื่องนี้",
  unlock: "ปลดล็อก",
  vaultCancelled: "Mac ที่จับคู่ไว้จะยังล็อกอยู่จนกว่าคุณจะปลดล็อกด้วย Face ID หรือรหัสผ่าน",
  vaultLocked: "ปลดล็อกมือถือเครื่องนี้ก่อน แล้วค่อยปลดล็อก Mac ที่จับคู่ไว้",
  unsupportedLink: "ลิงก์นี้ยังไม่รองรับที่นี่ เปิด หน้าแรก หรือ รอคุณอยู่ เพื่อดูสิ่งที่รออยู่",
  unsupportedRoute: "หน้านี้ยังไม่พร้อมใช้งานที่นี่ กลับไปที่ หน้าแรก เพื่อไปต่อ",
};

export function phoneWordsFor(lang: MobileLang = "en"): PhoneWords {
  return lang === "th" ? phoneWordsTh : phoneWords;
}

export function phoneStrings(lang: MobileLang = "en"): AppStrings {
  if (lang === "th") {
    const mac = th.mac;
    return {
      ...th,
      mac: {
        ...mac,
        revokeDevice: "รหัสอุปกรณ์ (เว้นว่างไว้สำหรับมือถือเครื่องนี้)",
        revokeBody: "เครื่องนี้จะเอาอุปกรณ์นั้นออกและปิดการเชื่อมต่อ การยกเลิกสิทธิ์อุปกรณ์อื่นต้องยืนยันด้วย passkey ส่วนมือถือเครื่องนี้ไม่ต้อง",
        revokeEverywhere: "ยกเลิกสิทธิ์มือถือเครื่องนี้จากทุกเครื่อง",
        revokeEverywhereBody: "เอามือถือเครื่องนี้ออกจากทุกเครื่องที่เชื่อมต่ออยู่? เครื่องที่ออฟไลน์จะยังมีชื่ออยู่จนกว่าคุณจะยกเลิกสิทธิ์ที่เครื่องนั้น",
        revokeEverywhereAsked: (asked, missed) =>
          `ส่งคำขอไปยัง ${asked} เครื่องให้เอามือถือเครื่องนี้ออกแล้ว${missed > 0 ? ` อีก ${missed} เครื่องไม่ได้เชื่อมต่อและจะยังมีชื่ออยู่` : ""}`,
        notSeen: "ยังไม่พบตั้งแต่เปิดแอป",
        loadFailed: "อ่านรายชื่อเครื่องที่จับคู่ไว้ไม่ได้ ปิดแอปแล้วเปิดใหม่อีกครั้ง",
        noScanner: "ใช้กล้องที่นี่ไม่ได้ กด คัดลอกลิงก์ บน Mac ของคุณแล้ววางด้านล่าง",
        failed: {
          ...mac.failed,
          no_passkeys: "แอปนี้ยังใช้ passkey ไม่ได้ จึงยังตอบแทน Mac ไม่ได้ ระหว่างนี้จับคู่ผ่าน Manut AI ใน Safari บนมือถือเครื่องนี้แทน",
        },
        forgetBody: "มือถือเครื่องนี้จะลบคีย์ของเครื่องนั้นและหยุดแสดงแชต หากเชื่อมต่ออยู่จะขอให้เครื่องนั้นยกเลิกสิทธิ์มือถือเครื่องนี้ด้วย หากออฟไลน์ให้เลิกจับคู่บนเครื่องนั้นเองด้วย passkey จะยังอยู่ในรหัสผ่านของมือถือจนกว่าคุณจะลบที่นั่น",
        practice: "โหมดฝึกใช้งานไม่มี Mac จริง วางข้อความอะไรก็ได้เพื่อจับคู่กับเครื่องจำลอง ซึ่งจะหายไปเมื่อออกจากโหมดฝึกหรือปิดแอป",
      },
    };
  }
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
