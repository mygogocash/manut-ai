// The words the moved frame tests read. The Mac words are this package's own English table; the words for when something
// happened are the web app's (apps/web/src/app/strings.ts, `whenToday` and the two beside it), written out here because the
// package's tests do not load an app. The frame's words are the desktop dictionaries' English `phone` area, a plain object
// with no imports of its own: they stay there so all four languages are written together (src/strings/frame.ts), and only
// src/ is held to the package's boundary (test/boundaries.test.ts).
import { phone as frameEn } from "../../../apps/desktop/src/i18n/en/phone";
import { settingsWordsOf } from "../src/settings/words";
import { fill, type FrameWords, type MobileStrings } from "../src/strings/frame";
import { macEn } from "../src/strings/mac";

export { fill };

/** The strings table a host hands the views, as the phone's carries it. */
export function phoneStrings(): MobileStrings {
  return {
    locale: "en-GB",
    whenToday: (clock) => `${clock} today`,
    whenTomorrow: (clock) => `${clock} tomorrow`,
    whenOn: (clock, date) => `${clock} on ${date}`,
    mac: macEn,
  };
}

const frame: FrameWords = frameEn;

export const phoneWords = { frame, settings: settingsWordsOf(frameEn) };
