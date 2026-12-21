import { describe, expect, it } from "vitest";
import { ownerStrings } from "../src/approve/strings";
import { deleteStrings } from "../src/delete/strings";
import { formatShortDate } from "../src/format";
import { joinStrings } from "../src/join/strings";
import { openStrings } from "../src/open/strings";
import { paidStrings } from "../src/paid/strings";
import { receiptStrings } from "../src/receipt/strings";
import { LINK_LOCALES, type LinkLocale } from "../src/ui/locale";

// Every link page keeps one table of words for each language (item 331). These tests hold every table to the English one, which
// the pages were written in: the same words for the same things, none left empty or in English by mistake, each name or number
// the English sentence holds still in the sentence, and the voice rules the canvas keeps for every language (no exclamation
// marks, no emoji, no em dashes, Western digits) and for Thai (no polite particles at the end of a sentence).

type Table = Record<string, unknown>;

const PAGES: Record<string, (locale: LinkLocale) => Table> = {
  approve: ownerStrings,
  delete: deleteStrings,
  join: joinStrings,
  paid: paidStrings,
  receipt: receiptStrings,
  open: openStrings,
};

const ALL_LANGUAGES: LinkLocale[] = [...LINK_LOCALES];
const OTHER_LANGUAGES = ALL_LANGUAGES.filter((locale): locale is Exclude<LinkLocale, "en"> => locale !== "en");

/// Made-up names and times to call every sentence with, so a table that drops one shows it. Each is one word that no language
/// would translate, as a person's name, a shop's name or a time is not.
const SENTINELS = ["SENTINELALPHA", "SENTINELBETA", "SENTINELGAMMA"] as const;

/// What a table says: each string, and what each function says when it is handed the sentinels, as a list of sentences (a
/// function may return a list, as the approval page's permission points are).
function said(table: Table): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [key, value] of Object.entries(table)) {
    if (typeof value === "string") out.set(key, [value]);
    else if (typeof value === "function") {
      const result = (value as (...args: unknown[]) => unknown)(...SENTINELS);
      out.set(key, Array.isArray(result) ? result.map(String) : [String(result)]);
    }
  }
  return out;
}

/// The letters a sentence is made of once its names and times are taken out. A sentence that puts a name beside a role, or a
/// date beside a time, has none, and is the same in more than one language, so it is neither checked against the English one
/// nor for the language's script.
function wordsIn(line: string): string {
  return SENTINELS.reduce((text, sentinel) => text.split(sentinel).join(""), line).replace(/[^\p{L}]/gu, "");
}

// The blocks each language is written in, named by code point so the classes read the same in any editor: Thai; kana and the
// Han characters; hangul; the Han characters. The checks for what a voice rule leaves out are the same, built from code points.
const SCRIPT: Record<Exclude<LinkLocale, "en">, RegExp> = {
  th: new RegExp("[\\u0e00-\\u0e7f]"),
  ja: new RegExp("[\\u3040-\\u30ff\\u4e00-\\u9fff]"),
  ko: new RegExp("[\\uac00-\\ud7af]"),
  zh: new RegExp("[\\u4e00-\\u9fff]"),
};
const EXCLAMATION = new RegExp("[!\\uff01]");
const EM_DASH = new RegExp("\\u2014");
const THAI_DIGIT = new RegExp("[\\u0e50-\\u0e59]");
const KANA_OR_HANGUL = new RegExp("[\\u3040-\\u30ff\\uac00-\\ud7af]");
// Chinese puts no space between two Chinese characters (it may beside a number or a Latin name, which the pages do).
const HAN_SPACE_HAN = new RegExp("[\\u4e00-\\u9fff] +[\\u4e00-\\u9fff]");
// Thai's polite particles: the two that end a statement or a question, and the one that ends an ask. The short one is only a
// particle at the end of a clause, so it is read only there ("คะแนน", a score, is a word that begins with it).
const THAI_PARTICLE = new RegExp("\\u0e04\\u0e48\\u0e30|\\u0e04\\u0e23\\u0e31\\u0e1a|\\u0e04\\u0e30(?=$|[\\s.,?:;])");

describe.each(Object.entries(PAGES))("the %s page's words", (_page, choose) => {
  const english = choose("en");
  const englishSaid = said(english);

  it("has an English table that says something in every place", () => {
    expect(englishSaid.size).toBeGreaterThan(0);
    for (const [key, lines] of englishSaid) {
      for (const line of lines) expect(line.trim(), key).not.toBe("");
    }
  });

  describe.each(OTHER_LANGUAGES)("in %s", (locale) => {
    const table = choose(locale);
    const spoken = said(table);

    it("has exactly the keys the English table has, each the same kind of thing", () => {
      expect(Object.keys(table).sort()).toEqual(Object.keys(english).sort());
      for (const key of Object.keys(english)) expect(typeof table[key], key).toBe(typeof english[key]);
    });

    it("says something in every place, and not the English words again", () => {
      for (const [key, lines] of spoken) {
        // A date locale is a tag for Intl and not a sentence, so it is checked on its own below.
        if (key === "locale") continue;
        const englishLines = englishSaid.get(key) ?? [];
        expect(lines.length, key).toBe(englishLines.length);
        lines.forEach((line, i) => {
          expect(line.trim(), key).not.toBe("");
          if (wordsIn(englishLines[i] ?? "") !== "") expect(line, `${key} is still the English words`).not.toBe(englishLines[i]);
        });
      }
    });

    it("is written in the language's own script, in every place but a date tag", () => {
      for (const [key, lines] of spoken) {
        if (key === "locale") continue;
        for (const line of lines) if (wordsIn(line) !== "") expect(line, key).toMatch(SCRIPT[locale]);
      }
    });

    it("keeps every name, time and number the English sentence holds, and the brand", () => {
      for (const [key, englishLines] of englishSaid) {
        const lines = spoken.get(key) ?? [];
        for (const sentinel of SENTINELS) {
          if (englishLines.some((line) => line.includes(sentinel))) {
            expect(lines.some((line) => line.includes(sentinel)), `${key} drops ${sentinel}`).toBe(true);
          }
        }
        if (englishLines.some((line) => line.includes("Manut AI"))) {
          expect(lines.some((line) => line.includes("Manut AI")), `${key} drops the brand, which stays in Latin`).toBe(true);
        }
      }
    });

    it("never writes the word for nothing or a missing value into a sentence", () => {
      for (const [key, lines] of spoken) for (const line of lines) expect(line, key).not.toMatch(/undefined|NaN|\[object|\bnull\b/);
    });
  });

  describe.each(ALL_LANGUAGES)("in %s, the canvas's voice rules", (locale) => {
    const spoken = said(choose(locale));

    it("has no exclamation mark, no emoji and no em dash, and writes its digits the Western way", () => {
      for (const [key, lines] of spoken) {
        for (const line of lines) {
          expect(line, `${key}: exclamation mark`).not.toMatch(EXCLAMATION);
          expect(line, `${key}: emoji`).not.toMatch(/\p{Extended_Pictographic}/u);
          expect(line, `${key}: em dash`).not.toMatch(EM_DASH);
          expect(line, `${key}: Thai digit`).not.toMatch(THAI_DIGIT);
        }
      }
    });
  });

  it("has no polite particle in Thai, which the canvas leaves out", () => {
    for (const [key, lines] of said(choose("th"))) {
      for (const line of lines) expect(line, key).not.toMatch(THAI_PARTICLE);
    }
  });

  it("writes no Japanese kana or Korean hangul in Chinese, so a Chinese table is not the wrong one", () => {
    for (const [key, lines] of said(choose("zh"))) {
      for (const line of lines) expect(line, key).not.toMatch(KANA_OR_HANGUL);
    }
  });

  it("writes no space between two Chinese characters", () => {
    for (const [key, lines] of said(choose("zh"))) {
      for (const line of lines) expect(line, key).not.toMatch(HAN_SPACE_HAN);
    }
  });
});

describe("the sentences that hold a time, a count or a choice, at their edges", () => {
  describe.each(ALL_LANGUAGES)("in %s", (locale) => {
    it("says an approval's time when it has one and says nothing of a time when it has none", () => {
      const s = ownerStrings(locale);
      for (const line of [s.alreadyAnswered("14:05"), s.approvedBy("Arm", "14:05"), s.declinedBy("Arm", "14:05")]) {
        expect(line).toContain("14:05");
      }
      for (const line of [s.alreadyAnswered(null), s.approvedBy("Arm", null), s.declinedBy("Arm", null)]) {
        expect(line.trim()).not.toBe("");
        expect(line).not.toMatch(/14:05|null|undefined/);
      }
      expect(s.approvedBy("Arm", null)).toContain("Arm");
      expect(s.alreadyAnsweredBy("Arm", true, "14:05")).toContain("14:05");
      expect(s.alreadyAnsweredBy("Arm", true, null)).not.toMatch(/null|undefined/);
      expect(s.alreadyAnsweredBy("Arm", true, "14:05")).not.toBe(s.alreadyAnsweredBy("Arm", false, "14:05"));
    });

    it("says a deletion's time when it has one", () => {
      const s = deleteStrings(locale);
      expect(s.alreadyAnswered("14:05")).toContain("14:05");
      expect(s.alreadyAnswered(null)).not.toMatch(/14:05|null|undefined/);
    });

    it("puts the time an answer is due into its hint whichever day it falls on, with no space between two Chinese characters", () => {
      // The sentinels the other tests hand a sentence are Latin, so a space the time's own Chinese words and the template add
      // between two Chinese characters ("在 明天") only shows when the real day words are put into it.
      for (const s of [ownerStrings(locale), deleteStrings(locale)]) {
        for (const when of [s.whenToday("22:26"), s.whenTomorrow("22:26"), s.whenOn("22:26", "12月15日")]) {
          const hint = s.expiresHint(when);
          expect(when).toContain("22:26");
          expect(hint).toContain(when);
          expect(hint).not.toMatch(HAN_SPACE_HAN);
        }
      }
    });

    it("writes a count as a Western number with a comma per thousand", () => {
      const s = deleteStrings(locale);
      for (const say of [s.goesMessages, s.goesReplies, s.goesPayments]) {
        expect(say(214)).toContain("214");
        expect(say(1204)).toContain("1,204");
        expect(say(0)).not.toMatch(/undefined|NaN/);
      }
      if (locale === "en") expect(s.goesMessages(1)).not.toBe(s.goesMessages(2));
    });

    it("says the tries a wrong code has left, and that it has ended at none", () => {
      const s = joinStrings(locale);
      expect(s.wrongCode(4)).toContain("4");
      expect(s.wrongCode(1)).toContain("1");
      expect(s.wrongCode(null)).not.toMatch(/null|undefined|NaN/);
      expect(s.wrongCode(0)).not.toBe(s.wrongCode(null));
      expect(s.wrongCode(0)).not.toBe(s.wrongCode(4));
      expect(s.minutes(10)).toContain("10");
      expect(s.hours(24)).toContain("24");
    });

    it("says what was bought and for how long, with the name left as it is", () => {
      const s = receiptStrings(locale);
      expect(s.domainLine("baandang.co", 1)).toContain("baandang.co");
      expect(s.domainLine("baandang.co", 3)).toContain("3");
    });

    it("holds the approval page's permission points as a list, with the shop's name where the English has it", () => {
      const points = ownerStrings(locale).consentPoints("Northlight Studio");
      expect(points.length).toBeGreaterThan(0);
      for (const point of points) expect(point.trim()).not.toBe("");
      expect(points.some((point) => point.includes("Northlight Studio"))).toBe(
        ownerStrings("en").consentPoints("Northlight Studio").some((point) => point.includes("Northlight Studio")),
      );
    });
  });
});

describe("the dates each language's pages write", () => {
  const PAID_AT = "2026-12-04T07:05:00Z";

  it("hands Intl a tag it knows, for every page that writes a date", () => {
    for (const locale of ALL_LANGUAGES) {
      for (const choose of [ownerStrings, deleteStrings, receiptStrings]) {
        const tag = (choose(locale) as { locale: string }).locale;
        expect(Intl.DateTimeFormat.supportedLocalesOf([tag]), `${locale}: ${tag}`).toHaveLength(1);
      }
    }
  });

  it("writes the Gregorian year in Thai too, as the canvas does (never 2569 unless the system asks)", () => {
    const th = formatShortDate(PAID_AT, receiptStrings("th").locale);
    expect(th).toContain("2026");
    expect(th).not.toContain("2569");
    expect(th).toContain("ธ.ค.");
  });

  it("writes the day in each language in the shop's own zone, with a year", () => {
    expect(formatShortDate(PAID_AT, receiptStrings("en").locale)).toBe("4 Dec 2026");
    for (const locale of OTHER_LANGUAGES) {
      const written = formatShortDate(PAID_AT, receiptStrings(locale).locale);
      expect(written, locale).toContain("2026");
      expect(written, locale).toContain("4");
    }
  });
});

// A call that failed, a phone that went offline and a link that ran out do not tell a page whether the answer landed, so the
// words for them claim no outcome (CodeRabbit on the pull request, 4 and 5 Dec 2026): never "nothing was sent", "nothing went
// out" or "nothing was removed". An Approve or a Delete forever that fails can still land a moment later, and so can one that
// failed earlier when a No or a Keep it fails after it, because the first valid decision wins and a call that was lost is not
// cancelled. That is why a No and a Keep it share the line of the answer before them, and none of the four may say what was
// or was not sent or removed. A link that ran out is also the page of a request answered through it a day before, since the
// API checks a link's expiry before it reads the request. The one line that may say that nothing happened is the deletion
// link's own invalid-link line, which the API gives only for a link that holds no confirmation.
describe("the words that follow a lost answer, a lost connection or a link that ran out", () => {
  const SAYS_NOTHING_HAPPENED: Record<LinkLocale, RegExp> = {
    en: /\bnothing\b/i,
    th: /ไม่มีอะไร/,
    ja: /何も/,
    ko: /아무것도/,
    zh: /任何内容/,
  };
  const CLAIMS_NO_OUTCOME: Array<[page: string, key: string]> = [
    ["approve", "offline"],
    ["approve", "decisionFailed"],
    ["approve", "decisionUnclear"],
    ["approve", "linkExpiredBody"],
    ["approve", "linkInvalidBody"],
    ["delete", "offline"],
    ["delete", "decisionFailed"],
    ["delete", "decisionUnclear"],
    ["delete", "linkExpiredBody"],
    ["delete", "linkExpiredBody24"],
    ["delete", "linkExpiredBodyUnknown"],
    ["delete", "operatorLinkExpiredBody"],
    ["delete", "operatorLinkExpiredBodyUnknown"],
    ["join", "joinFailed"],
  ];

  /// One page's table in one language, and a failure that names the page when the list above has a typo in it.
  function tableOf(page: string, locale: LinkLocale): Table {
    const choose = PAGES[page];
    if (!choose) throw new Error(`there is no link page called ${page}`);
    return choose(locale);
  }

  it.each(ALL_LANGUAGES)("claim no outcome that the page cannot know, in %s", (locale) => {
    for (const [page, key] of CLAIMS_NO_OUTCOME) {
      const line = tableOf(page, locale)[key];
      expect(typeof line, `${page}.${key}`).toBe("string");
      expect(line as string, `${page}.${key}`).not.toMatch(SAYS_NOTHING_HAPPENED[locale]);
    }
  });

  const COULD_NOT_CONFIRM: Record<LinkLocale, RegExp> = {
    en: /Couldn't confirm your answer/,
    th: /ยืนยันคำตอบของคุณไม่ได้/,
    ja: /回答を確認できませんでした/,
    ko: /응답을 확인하지 못했습니다/,
    zh: /无法确认你的回答/,
  };

  it.each(ALL_LANGUAGES)("say of a failed answer, whichever it was, only that it could not be confirmed, in %s", (locale) => {
    // Not even "not yet": the line stays on screen after the reply goes out or the data is deleted, and would turn false. The
    // same one line serves Approve and No, Delete forever and Keep it: the strings have no separate line for a No or a Keep it.
    const SAYS_WHAT_HAPPENED: Record<LinkLocale, RegExp> = {
      en: /\byet\b|\bsent\b|\bdeleted\b|\bremoved\b/i,
      th: /ยังไม่|ถูกส่ง|ถูกลบ|ถูกเอาออก/,
      ja: /まだ|送信|削除/,
      ko: /아직|전송|삭제|제거/,
      zh: /尚未|发送|删除|移除/,
    };
    for (const [page, line] of [
      ["approve", ownerStrings(locale).decisionFailed],
      ["delete", deleteStrings(locale).decisionFailed],
    ] as const) {
      expect(line, `${page} ${locale}`).toMatch(COULD_NOT_CONFIRM[locale]);
      expect(line, `${page} ${locale}`).not.toMatch(SAYS_WHAT_HAPPENED[locale]);
    }
  });

  const COULD_NOT_CONFIRM_JOIN: Record<LinkLocale, RegExp> = {
    en: /could not confirm whether you joined/,
    th: /ยืนยันไม่ได้ว่าคุณเข้าร่วมแล้วหรือยัง/,
    ja: /参加できたかどうかを確認できませんでした/,
    ko: /참여했는지 확인하지 못했습니다/,
    zh: /无法确认你是否已加入/,
  };

  it.each(ALL_LANGUAGES)("say of a join that got no answer only that it could not be confirmed, in %s", (locale) => {
    // The API commits a join before it answers, so an answer that was lost, or a 503 that follows the write, can follow a join
    // that landed: "You have not joined yet" would then be false (CodeRabbit on the pull request, 4 Dec 2026). The words for
    // "nothing happened" above cannot catch it, because this line is about the person and not about anything sent or removed.
    const SAYS_NOT_JOINED: Record<LinkLocale, RegExp> = {
      en: /\bnot joined\b|\byet\b/i,
      th: /ยังไม่/,
      ja: /まだ|していません|できていません/,
      ko: /아직|하지 않/,
      zh: /尚未|还没|未加入|没有加入/,
    };
    const line = joinStrings(locale).joinFailed;
    expect(line, locale).toMatch(COULD_NOT_CONFIRM_JOIN[locale]);
    expect(line, locale).not.toMatch(SAYS_NOT_JOINED[locale]);
  });

  it.each(ALL_LANGUAGES)("send a person with the wrong account to the address that received the invitation, in %s", (locale) => {
    // Chinese once said "the address ${owner} sent the invitation from", which is the sender's, not the invited person's.
    const RECEIVED: Record<LinkLocale, RegExp> = {
      en: /sent the invite to/,
      th: /ส่งคำเชิญถึง/,
      ja: /招待が届いた/,
      ko: /초대를 받은/,
      zh: /请使用收到 SENTINELALPHA 邀请的邮箱/,
    };
    const hint = joinStrings(locale).wrongEmailHint("SENTINELALPHA");
    expect(hint).toMatch(RECEIVED[locale]);
    if (locale === "zh") expect(hint).not.toContain("发送邀请");
  });

  const ONE_HOUR: Record<LinkLocale, string> = {
    en: "1 hour",
    th: "1 ชั่วโมง",
    ja: "1 時間",
    ko: "1시간",
    zh: "1 小时",
  };
  const TWENTY_FOUR_HOURS: Record<LinkLocale, string> = {
    en: "24 hours",
    th: "24 ชั่วโมง",
    ja: "24 時間",
    ko: "24시간",
    zh: "24 小时",
  };
  const HOUR_UNIT: Record<LinkLocale, RegExp> = {
    en: /\bhours?\b/i,
    th: /ชั่วโมง/,
    ja: /時間/,
    ko: /시간/,
    zh: /小时/,
  };

  it.each(ALL_LANGUAGES)("states 1 hour, 24 hours, or no duration accurately for each delete link variant, in %s", (locale) => {
    const s = deleteStrings(locale);
    const oneHour = ONE_HOUR[locale];
    const oneDay = TWENTY_FOUR_HOURS[locale];
    expect(s.expiredTitle).toContain(oneHour);
    expect(s.expiredTitle).not.toContain("24");
    expect(s.expiredTitle).not.toContain(oneDay);
    expect(s.linkExpiredBody).toContain(oneHour);
    expect(s.linkExpiredBody).not.toContain("24");
    expect(s.linkExpiredBody).not.toContain(oneDay);
    expect(s.linkExpiredBody).toContain("Manut AI");
    expect(s.expiredTitle24).toContain(oneDay);
    expect(s.expiredTitle24).not.toContain(oneHour);
    expect(s.linkExpiredBody24).toContain(oneDay);
    expect(s.linkExpiredBody24).not.toContain(oneHour);
    expect(s.linkExpiredBody24).toContain("Manut AI");
    expect(s.operatorLinkExpiredBody).toContain(oneDay);
    expect(s.operatorLinkExpiredBody).not.toContain(oneHour);
    expect(s.operatorLinkExpiredBody).toContain("Manut AI");
    for (const unknown of [s.unknownExpiredTitle, s.linkExpiredBodyUnknown, s.operatorLinkExpiredBodyUnknown]) {
      expect(unknown).not.toContain(oneHour);
      expect(unknown).not.toContain(oneDay);
      expect(unknown).not.toMatch(HOUR_UNIT[locale]);
      expect(unknown).not.toMatch(/\b(1|24)\b/);
    }
    expect(s.linkExpiredBodyUnknown).toContain("Manut AI");
    expect(s.operatorLinkExpiredBodyUnknown).toContain("Manut AI");
    expect(s.expiredHint).toContain("Manut AI");
    expect(s.operatorExpiredHint).toContain("Manut AI");
    // Owner-requested and unattributed intros and kept hints never claim the Manut AI team asked for it.
    expect(s.intro).not.toContain("Manut AI");
    expect(s.unknownIntro).not.toContain("Manut AI");
    expect(s.keptHint).not.toContain("Manut AI");
    expect(s.linkInvalidBody).not.toContain("LINE");
  });
});
