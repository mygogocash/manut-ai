// The words of the one question voice asks before audio leaves the device, and of the sentence it says when an ask opens,
// for the iPhone and the web app (item 346a). The desktop says the same through its own dictionaries (`voice.consent*`
// and `voice.askSpoken` in apps/desktop/src/i18n); these two apps have no Thai dictionary yet (item 334 brings it), and
// this question must be asked in the person's own language, Thai included, so its words are here, keyed by the language
// the person speaks. The Thai is Claude's draft for the owner's writer to approve (docs/decisions/346a-mobile-voice.md).
import type { Spoken } from "./rules";

/** Where the audio goes when this device cannot recognize a language itself: Apple's servers on the iPhone, the
 *  browser's own speech service on the web. */
export type Platform = "iphone" | "web";

export interface ConsentWords {
  title: string;
  body: string;
  yes: string;
  no: string;
}

export interface VoiceWords {
  /** The question before the first listen in a language that would leave the device. */
  consent(platform: Platform, lang: Spoken): ConsentWords;
  /** Said aloud, once, when an ask opens while voice mode is on. */
  askSpoken: string;
}

const en: VoiceWords = {
  consent(platform, lang) {
    const name = lang === "th-TH" ? "Thai" : "English";
    if (platform === "iphone") {
      return {
        title: `${name} is turned into text by Apple's servers`,
        body: `This phone cannot recognize ${name} by itself. To listen in ${name}, what you say is sent to Apple's servers while you speak, and the words come back. Manut AI keeps no recording. You can change this in the app's voice settings.`,
        yes: "Use Apple's servers",
        no: "Not now",
      };
    }
    return {
      title: `${name} is turned into text by your browser's speech service`,
      body: `To listen in ${name}, this browser sends what you say to its own speech service while you speak (Apple's in Safari, Google's in Chrome), and the words come back. Manut AI keeps no recording. You can change this in the app's voice settings.`,
      yes: "Use the browser's service",
      no: "Not now",
    };
  },
  askSpoken: "There is something to approve. Please decide on the screen.",
};

const th: VoiceWords = {
  consent(platform, lang) {
    const name = lang === "th-TH" ? "ภาษาไทย" : "ภาษาอังกฤษ";
    if (platform === "iphone") {
      return {
        title: `${name}จะถูกแปลงเป็นข้อความโดยเซิร์ฟเวอร์ของ Apple`,
        body: `โทรศัพท์เครื่องนี้แปลง${name}เป็นข้อความเองไม่ได้ ระหว่างที่คุณพูด เสียงของคุณจะถูกส่งไปที่เซิร์ฟเวอร์ของ Apple แล้วข้อความจะถูกส่งกลับมา Manut AI ไม่เก็บเสียงของคุณไว้ คุณเปลี่ยนเรื่องนี้ได้ในการตั้งค่าเสียงของแอป`,
        yes: "ใช้เซิร์ฟเวอร์ของ Apple",
        no: "ไว้ทีหลัง",
      };
    }
    return {
      title: `${name}จะถูกแปลงเป็นข้อความโดยบริการเสียงของเบราว์เซอร์`,
      body: `ระหว่างที่คุณพูด เบราว์เซอร์นี้จะส่งเสียงของคุณไปที่บริการแปลงเสียงของตัวเอง (ของ Apple ใน Safari หรือของ Google ใน Chrome) แล้วข้อความจะถูกส่งกลับมา Manut AI ไม่เก็บเสียงของคุณไว้ คุณเปลี่ยนเรื่องนี้ได้ในการตั้งค่าเสียงของแอป`,
      yes: "ใช้บริการของเบราว์เซอร์",
      no: "ไว้ทีหลัง",
    };
  },
  askSpoken: "มีเรื่องที่ต้องอนุมัติ กรุณาตัดสินใจบนหน้าจอ",
};

/** The words in the language the person speaks to the app. */
export const voiceWords = (lang: Spoken): VoiceWords => (lang === "th-TH" ? th : en);
