// What a fact's words must never hold (docs/design/redesign/flows/more.md, Memory: "Memory never holds passwords, card
// numbers or full ID numbers; if you type one, it refuses and says why"). The team uses what it knows in its answers to
// anyone who writes, so a password, a card number or an ID number kept here could be said to someone it must never reach.
//
// This can only tell what the words look like: thirteen digits may be an ID number or an order number, and nothing here
// can know which unless the words say. So it answers with the kind of thing they looked like, and where the shape alone
// decides, it refuses. It finds:
//
// - A card number: 13 to 19 digits that start as a card network's numbers do (`CARD_START`) and pass the Luhn check,
//   written together or split where a card's printed groups split (`cardSplits`).
// - A Thai ID number: 13 digits whose last is the check digit of the first twelve, together or split where an ID card's
//   printed groups split, 1-2345-67890-12-1 (`ID_SPLITS`).
// - A password given after a word that names one ("password", "รหัสผ่าน", "パスワード", "비밀번호", "密码", a PIN, a
//   one-time code, a door code). See `PASSWORD_WORDS` for the words and `givesPassword` for what counts as given: one word
//   or several ("Wifi password: correct horse battery staple", `givesPhrase`), but not a sentence about a password ("Wifi
//   password: ask the staff"), which only its words tell apart, so a passphrase that holds a word of a sentence is kept.
//
// The checks alone would refuse one ordinary number in ten, so how the digits are written decides as much: a list of sizes
// or years, two phone numbers and a row of prices are not split as a card or an ID is. A number written whole straight
// after a word that says what it is (an order's, a parcel's, a receipt's) is that (`REFERENCE_BEFORE`), and a company's
// tax ID, which starts with 0 and is printed on every tax invoice, is kept after a word naming it (`TAX_BEFORE`).
//
// Digits count in every form a person types them: 0 to 9, Thai digits (๐ to ๙), and full-width digits (folded by NFKC).
// Only the kind ever leaves this file: never the words, a part of them, or where in them it was found.

export type PrivateKind = "password" | "card_number" | "id_number";

/** The fewest and the most digits a card number has (ISO/IEC 7812). */
const CARD_MIN = 13;
const CARD_MAX = 19;
/** A Thai ID number's digits: twelve, then their check digit. */
const THAI_ID = 13;
/** The most spaces and dashes (and full stops, in a card's or an ID's number) between two groups of one number, so
 *  "4111 - 1111" is one number and a list is not. */
const MAX_GAP = 3;
/** How many words after a password word its value is looked for, so "the password for the admin page is ..." is read. */
const MAX_WORDS_TO_VALUE = 8;
/** The fewest plain words read as one password, a passphrase (item 364b), straight after a colon or an equals sign, which say
 *  that what follows is the value ("Wifi password: correct horse"), and straight after "is" and the like, where two plain
 *  words are as often what the password is like ("The password is case sensitive"). */
const MIN_PHRASE_AFTER_MARK = 2;
const MIN_PHRASE_AFTER_LINK = 3;
/** The most words a passphrase is read to have. Plain words past this many are read as a sentence even with no word of one
 *  among them, and no more of them are read, so the scan for a passphrase stops after this many words however long the
 *  words are. */
const MAX_PHRASE_WORDS = 8;
/** The fewest characters a password is taken to have, unless it is in quotes: "8 characters" and "every 3 months" are
 *  not passwords. */
const MIN_PASSWORD = 4;
/** The digits a PIN, a one-time code or a door code has. */
const MIN_CODE = 4;
const MAX_CODE = 12;
const THAI_ZERO = 0x0e50;

/** How many characters before a number are read for a word saying what it is ("Tracking number: ", "เลขที่คำสั่งซื้อ "),
 *  so the look back is bounded however many numbers the words hold. */
const LABEL_WINDOW = 48;

/** What separates the groups of one number: spaces of any kind, and dashes of any kind, the minus sign and the Japanese
 *  long vowel mark, which a Japanese keyboard types between digit groups. */
const GAP = String.raw`[\s\-‐-―−ー]`;
const NUMBER = new RegExp(String.raw`\d+(?:${GAP}{1,${MAX_GAP}}\d+)*`, "gu");
const GAPS = new RegExp(`${GAP}+`, "u");
/** A card's or an ID's groups may be split by full stops too ("4111.1111.1111.1111"). Only those two are read across
 *  them: a password's value is not, so "PIN 1.5" stays two numbers. */
const CARD_GAP = String.raw`[\s\-‐-―−ー.]`;
const CARD_NUMBER = new RegExp(String.raw`\d+(?:${CARD_GAP}{1,${MAX_GAP}}\d+)*`, "gu");
const CARD_GAPS = new RegExp(`${CARD_GAP}+`, "u");

/** The first digits a card network issues numbers from (ISO/IEC 7812): Visa 4; Mastercard 51 to 55 and 2221 to 2720;
 *  Maestro 50 and 56 to 69; Mir 2200 to 2204; American Express 34 and 37; JCB 3528 to 3589; Diners Club 300 to 305, 3095,
 *  36, 38 and 39; Discover and UnionPay in 6. A number that starts otherwise (a year such as 2015, an order number from 0,
 *  1, 7, 8 or 9) is no card's. */
const CARD_START = /^(?:[456]|3(?:0[0-5]|095|4|5(?:2[89]|[3-8]\d)|[6-9])|2(?:20[0-4]|22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720))/u;
/** Where an ID card prints its number's groups apart: 1-2345-67890-12-1, after the 1st, 5th, 10th and 12th digits. Some of
 *  them may be run together ("1-2345-67890-121"); a split anywhere else is not how an ID number is written. */
const ID_SPLITS: ReadonlySet<number> = new Set([1, 5, 10, 12]);

/** A Latin word stands alone ("pin" is not in "spinach" or "pinned"), but digits may follow it straight away
 *  ("password1234"); the other scripts join the next word without a space, so their words have no edge to find. The
 *  character before the word is matched, not looked behind at: macOS 11's WebKit, which the desktop app still supports,
 *  cannot parse a lookbehind (apps/desktop/src/code/bundleCompatibility.ts), and only where a match ends is used. */
const latin = (words: string): string => String.raw`(?:^|[^\p{Script=Latin}\p{N}])(?:${words})(?!\p{Script=Latin})`;

/** A pattern of words, written in the form the text is read in (`readable`'s NFKC). NFKC takes Thai's SARA AM apart
 *  ("ำ" is "ํ" and "า"), so a word such as "คำสั่งซื้อ" written as it is typed would never match the words it is read in. */
const wordsIn = (source: string, flags: string): RegExp => new RegExp(source.normalize("NFKC"), flags);

/** The words that say a number written whole straight after them is an order's, a parcel's, an invoice's, a receipt's or
 *  another reference, with their words for "number" ("Order no. 2512110004560", "เลขที่คำสั่งซื้อ: ...", "注文番号："), or
 *  "#". Only the one number straight after is that: an order number is never written in a card's or an ID's groups, so
 *  "Order 4111 1111 1111 1111" is still a card number. No word that may name a card or a payment ("card", "pay", "refund",
 *  "account") is here. */
const REFERENCE_BEFORE = wordsIn(String.raw`(?:(?:${[
  latin(String.raw`(?:orders?|po|tracking|parcel|package|shipment|waybill|awb|invoice|inv|receipt|ref|reference|booking|reservation|transaction|txn|sku|item|product|barcode|ean|upc|gtin|isbn|serial|sn|model|ticket|case)(?:\s*(?:no\.?|number|num|nr|id|code))*`),
  String.raw`(?:คำสั่งซื้อ|ใบสั่งซื้อ|ออเดอร์|ออร์เดอร์|พัสดุ|ใบเสร็จ|ใบแจ้งหนี้|ใบกำกับภาษี|ใบกำกับ|อ้างอิง|บาร์โค้ด|สินค้า|แทร็ก|ติดตาม|การจอง|ธุรกรรม)(?:หมายเลข|เลขที่|เลข|รหัส)?`,
  String.raw`(?:注文|追跡|伝票|送り状|請求書|領収書|品番|型番|商品|予約|取引)(?:番号|ナンバー|コード)?`,
  String.raw`(?:주문|송장|운송장|영수증|상품|추적|예약|거래|택배|바코드)(?:번호|코드)?`,
  String.raw`(?:订单|訂單|运单|運單|快递|快遞|发票|發票|收据|收據|货号|貨號|商品|追踪|追蹤|预订|預訂|交易|条码|條碼|单号|單號)(?:号|號|编号|編號|号码|號碼)?`,
].join("|")})[\s#:.\-]*|#\s*)$`, "iu");
/** The words naming a tax ID. Every juristic person's tax ID in Thailand starts with 0 and is printed on its tax invoices,
 *  so a number from 0 after one of these is a company's, which may be kept. A person's tax ID is their ID number (it starts
 *  from 1 to 8) and is refused after these words as anywhere. */
const TAX_BEFORE = wordsIn(String.raw`(?:${[
  latin(String.raw`(?:tax(?:payer)?\s*(?:id|no\.?|number)|tin|vat\s*(?:id|no\.?|number))`),
  String.raw`(?:เลข(?:ประจำตัว|ที่)?ผู้เสียภาษี(?:อากร)?|เลขภาษี|ทะเบียนนิติบุคคล)(?:เลขที่)?`,
].join("|")})[\s#:.\-]*$`, "iu");

/** The words in the scripts that write without spaces between words, read as runs: Thai, Chinese, Japanese and Korean. */
const RUN_CHARS = String.raw`\p{Script=Thai}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Hangul}`;
const RUN = new RegExp(`^[${RUN_CHARS}]+$`, "u");
/** The quotes that close in English, French, Chinese and Japanese. */
const CLOSE_QUOTES = "”’»」』";
/** The three of them that Swedish and Finnish open a quote with as well ('Lösenord: ”sol”', '’sol’', '»sol»'). */
const OPEN_TOO = "”’»";
/** What `OPENS` and `CLOSES` take off a value, but for the quotes that close: quotes holding only these hold nothing. */
const BARE = String.raw`"'“‘„«「『([)\].,!?`;
/** Each opening quote with its own closing quote, holding nothing but `BARE` ('「」', '“”', and Swedish '’’', which closes
 *  with the quote it opens with). */
const EMPTY_PAIR = ["“”", "‘’", "„”", "«»", "「」", "『』", "””", "’’", "»»"]
  .map((pair) => `${pair[0]}[${BARE}]*${pair[1]}`)
  .join("|");
/** A value in quotes, read whole although it holds spaces, a colon or Thai, Chinese, Japanese or Korean ('Password:
 *  "ab:cd"', '密码："阳光灿烂"'). It opens at a quote that starts a piece, one of `OPEN_TOO` only with no space straight
 *  after it, so a path written "Account » Password » Reset » Confirm" opens nothing, and it closes at the first quote not
 *  followed by a Latin letter or a digit, so an apostrophe inside a word ("the router's shelf") closes nothing. An opening
 *  quote with its own closing quote straight after holds nothing (`EMPTY_PAIR`). Any other quote or mark straight after
 *  the opening quote is in the value: a straight quote opens too ('Password: "". Day 2026"'), and a closing quote of
 *  another pair closes nothing there ('Password: "’Tis the season"', CodeRabbit on #1168). Lookahead only: macOS 11's
 *  WebKit cannot parse a lookbehind (`latin`). */
const QUOTED_PIECE = String.raw`(?:${EMPTY_PAIR}|(?:["'“‘„«「『]|[${OPEN_TOO}](?=\S))[${BARE}]*[^\n${BARE}][^\n]*?["'${CLOSE_QUOTES}])(?![\p{Script=Latin}\p{N}])`;
/** One piece of a sentence: a value in quotes (the one group), a colon or an equals sign, a run of Thai, Chinese, Japanese
 *  or Korean, or anything else up to a space. */
const TOKEN = new RegExp(`(${QUOTED_PIECE})|[:=]|[${RUN_CHARS}]+|[^\\s:=${RUN_CHARS}]+`, "gu");
/** Where a sentence ends: a full stop, a mark or a semicolon before a space or the end, a new line, or the Japanese and
 *  Chinese full stop. A full stop inside a word ("Shop.2026") does not end anything, and neither does one inside a value in
 *  quotes (`sentenceEnd`). */
const SENTENCE_END = /[.!?;](?=\s|$)|[\n。]/u;
/** A line ending in a colon or an equals sign, whose value a label written above it puts on the next line ("Wifi
 *  password:" then "coffeelover2026"). */
const MARK_ENDS_LINE = /[:=]\s*$/u;

/** The words that join a password word to its value: "is", "was", "be", "'s", and, at the end of a run, Thai "คือ" and
 *  "เป็น", Japanese "は" and "が", Chinese "是", "为" and "為", and Korean "는", "은" and "가". A colon or an equals sign joins
 *  too, and more strongly (`givesPassword`). */
const LATIN_LINKS: ReadonlySet<string> = new Set(["is", "was", "be", "'s", "’s"]);
/** A possessive straight after a password word ("The PIN's "4821""): a link, read before anything could take its
 *  apostrophe for a quote that opens a value. */
const POSSESSIVE = /^['’]s(?![\p{Script=Latin}\p{N}])/u;
/** The quotes that only close straight after a password word: there each closes the label the word stands in ('“PIN” is
 *  "4821"', "「PIN」は"), the three that open a value in Swedish and Finnish too (`OPEN_TOO`). */
const CLOSE_ONLY = new RegExp(`^[${CLOSE_QUOTES}]`, "u");
/** What stands on either side of an apostrophe inside a word ("shop's"), which opens and closes nothing. */
const WORD_CHAR = /[\p{L}\p{N}]/u;
const RUN_LINK = /(?:คือ|เป็น|は|が|是|为|為|는|은|가)$/u;
/** The links after which a plain word is not taken for a password: "be" joins a value with a digit, a symbol or quotes
 *  ("will be Cafe2027"), but the one word after it is far more often what happens to a password ("Passwords must be
 *  changed.", "the field must not be empty"). */
const WEAK_LINKS: ReadonlySet<string> = new Set(["be"]);

/** The words that name a password, and what its value may be: `any` for a password, or `digits` for a PIN, a one-time
 *  code or a door code, which are digits only. Longer words come first, so "pin code" is read before "pin". A word that
 *  names a code meant to be shared ("discount code", "รหัสสินค้า", "รหัสไปรษณีย์") is not here. */
const PASSWORD_WORDS: readonly { words: RegExp; value: "any" | "digits" }[] = [
  {
    value: "any",
    words: wordsIn([
      latin(String.raw`pass(?:word|phrase|code)s?|passwd|pwd|pw|wi-?fi (?:code|key)s?`),
      "รหัสผ่าน|พาสเวิร์ด|พาสเวิด|รหัสลับ",
      // A device's, a system's or an account's code, which Thai calls รหัส with what it opens.
      "รหัสเข้าเครื่อง|รหัสเข้าระบบ|รหัสปลดล็อ[คก]|รหัสล็อ[คก]|รหัสเฟส(?:บุ๊[คก])?|รหัสอีเมล|รหัสแอดมิน",
      String.raw`รหัส ?(?:wi-?fi|ไวไฟ)`,
      "パスワード|パスフレーズ|パスコード",
      "비밀번호|패스워드|암호",
      "密码|密碼|口令",
    ].join("|"), "giu"),
  },
  {
    value: "digits",
    words: wordsIn([
      latin(String.raw`pin (?:code|number)s?|pins?|otps?|one[- ]?time (?:code|pin)s?|verification codes?`),
      latin(String.raw`(?:door|gate|alarm|safe|lock|locker|entry|access) codes?`),
      String.raw`รหัส ?(?:pin|พิน|atm|เอทีเอ็ม|otp|โอทีพี)|รหัสยืนยัน|รหัสประตู|รหัสตู้เซฟ|รหัสเซฟ`,
      "暗証番号|認証コード|確認コード",
      "인증번호|핀번호",
      "验证码|驗證碼",
    ].join("|"), "giu"),
  },
];

/** Quotes and brackets that open a value, and those that close it with the marks that end a sentence or a phrase
 *  (`withoutClosing`). */
const OPENS = /^["'“‘„«「『([]+/u;
const CLOSES: ReadonlySet<string> = new Set(['"', "'", "”", "’", "»", "」", "』", ")", "]", ".", ",", "!", "?"]);
/** A value in quotes, opened and closed ("'s" opens nothing), by a Swedish or a Finnish quote too ('’sol’'). */
const QUOTED = new RegExp(`^["'“‘„«「『${OPEN_TOO}].*["'${CLOSE_QUOTES}][.,!?)\\]]*$`, "u");
/** Every quote and bracket a PIN's or a code's digits may stand in, whichever way a language turns them ('PIN: ’4821’',
 *  '„4821“', '»4821«'), the spaces inside them ('PIN : « 4821 »'), and the marks that end a sentence or a phrase after
 *  them. Only a value in quotes holds a space (`QUOTED_PIECE`): read whole, one holding other words as well is no code,
 *  and after a colon its words are read one by one (`givesPassword`). What stands before the digits is matched from the
 *  start; what stands after them is read back from the end (`digitsWithin`). */
const BEFORE_DIGITS = /^[\s"'“‘„‚«‹「『”’»›」』([]+/u;
const AFTER_DIGITS: ReadonlySet<string> = new Set(['"', "'", "“", "‘", "„", "‚", "«", "‹", "「", "『", "”", "’", "»", "›", "」", "』", ")",
  "]", ".", ",", "!", "?"]);
const SPACE = /^\s$/u;
/** A value that ends its phrase though more follows ("coffeelover, ask the staff for a new one"): it ends in a comma or a
 *  closing bracket, with only closing quotes after it (`endsWithPhraseMark`). */
const PHRASE_MARKS: ReadonlySet<string> = new Set([",", ")", "]"]);
const QUOTES_AFTER: ReadonlySet<string> = new Set(['"', "'", "”", "’", "»", "」", "』"]);
/** A piece made only of pictures (emoji, a skin tone, a flag, and what joins them): it says how the words feel, not more of
 *  them, so a value straight before one ends its phrase ("correct horse battery staple" and a smiling face), as one before a
 *  comma does. The joiner and the selector that asks for a picture are named by their properties, as the others are: written
 *  as characters, one straight after the other reads as a combining sequence in a class of single characters. The tag
 *  characters that spell a region after a black flag (England's, Scotland's, Wales's) have no property of their own, so they
 *  are their block's range. `\p{Emoji_Component}` would take them too, but it takes the digits, '#' and '*' as well. */
const PICTURES = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{Join_Control}\p{Variation_Selector}\u{E0020}-\u{E007F}]+$/u;
/** The words that close a sentence in Thai (its polite words), Japanese and Korean (their "is"), with nothing more said in it:
 *  a value straight before one ends its phrase, as one before a comma does ("รหัสไวไฟคือ coffeelover ค่ะ", "パスワードは cafe
 *  です"). Any other word in those scripts may carry the sentence on ("パスワードは Settings で変えます"), so it ends nothing. */
const CLOSING_WORD = wordsIn("^(?:ครับผม|ครับ|คับ|ค่ะ|คะ|ค่า|นะ(?:คะ|ครับ)?|จ้ะ|จ้า|です|でした|だ|입니다|이에요|예요)$", "u");
/** A plain word of a passphrase: Latin letters, with a hyphen or an apostrophe inside it, as password generators join words
 *  ("correct-horse-battery-staple") and as English writes "Mali's" and "don't". Each part between hyphens counts as a word.
 *  Thai, Chinese, Japanese and Korean are letters too, but a run of them is the sentence around a password, which those
 *  scripts write without spaces ("パスワード: Settings で変えます"), never a word of one here. Linear: a hyphen or an apostrophe
 *  must stand between two runs of letters, which match neither. */
const PLAIN_WORD = /^\p{Script=Latin}+(?:[-'’]\p{Script=Latin}+)*$/u;
/** The words that make plain words after a password word read as a sentence about it rather than as the password, wherever
 *  they stand among them ("Wifi password: on the receipt", "changes every Monday"): English articles, pronouns,
 *  prepositions and conjunctions, "be", "do", "have", the modals and "not", the words for when, how often, how much and
 *  where, and the numbers to twelve ("Password policy: minimum eight characters"). A passphrase that holds one is kept: the
 *  limit of item 364b. */
const SENTENCE_WORDS: ReadonlySet<string> = new Set([
  // Articles, determiners and pronouns.
  "a", "an", "the", "this", "that", "these", "those", "my", "your", "our", "their", "his", "her", "its", "each", "every", "all",
  "any", "some", "no", "none", "same", "other", "others", "another", "both", "either", "neither", "such", "own", "much", "many",
  "more", "most", "few", "less", "least", "several", "enough", "i", "me", "you", "he", "him", "she", "it", "we", "us", "they",
  "them", "who", "whom", "whose", "which", "what", "someone", "anyone", "everyone", "nobody", "somebody", "anybody", "everybody",
  "something", "anything", "nothing", "everything", "mine", "yours", "ours", "theirs", "myself", "yourself", "itself",
  "ourselves", "themselves",
  // Prepositions and conjunctions.
  "on", "in", "at", "by", "for", "from", "to", "of", "with", "without", "under", "over", "above", "below", "beneath",
  "underneath", "behind", "beside", "besides", "near", "next", "inside", "outside", "into", "onto", "off", "out", "up", "down",
  "about", "after", "before", "until", "till", "since", "during", "through", "throughout", "via", "per", "between", "among",
  "around", "across", "against", "along", "beyond", "within", "upon", "like", "unlike", "than", "as", "plus", "except",
  "toward", "towards", "opposite", "and", "or", "but", "nor", "so", "if", "then", "else", "when", "whenever", "while", "where",
  "wherever", "because", "unless", "though", "although", "whether", "once",
  // "Be", "do", "have", the modals and "not".
  "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did", "done", "have", "has", "had", "will", "would",
  "shall", "should", "can", "could", "may", "might", "must", "cannot", "not", "never",
  // When, how often, how much and where.
  "very", "too", "quite", "rather", "really", "just", "only", "also", "even", "still", "already", "always", "usually", "often",
  "sometimes", "rarely", "seldom", "ever", "again", "now", "soon", "later", "today", "tonight", "tomorrow", "yesterday",
  "hourly", "daily", "weekly", "biweekly", "fortnightly", "monthly", "quarterly", "yearly", "annually", "here", "there",
  "everywhere", "somewhere", "anywhere",
  "nowhere", "first", "last", "ago", "yet", "twice", "almost", "maybe", "perhaps", "please", "o'clock",
  // Numbers.
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
]);
/** The words a sentence about a password starts with when it says what to do or where the password is, read only as the first
 *  of the plain words ("Wifi password: ask staff", "printed receipt", "front desk"). Further in, such a word is as likely a
 *  passphrase's ("correct horse find staple"), so it decides nothing there. */
const LEADING_WORDS: ReadonlySet<string> = new Set([
  // What to do.
  "ask", "asks", "asked", "see", "sees", "seen", "check", "checks", "checked", "call", "calls", "called", "contact", "contacts",
  "look", "looks", "find", "finds", "use", "uses", "used", "type", "typed", "enter", "entered", "change", "changes", "changed",
  "reset", "resets", "set", "sets", "get", "gets", "got", "scan", "scanned", "tap", "press", "click", "go", "goes", "visit",
  "read", "write", "writes", "written", "wrote", "request", "requests", "requested", "follow", "sign", "log", "update",
  "updates", "updated", "try", "tell", "told", "give", "gives", "given", "send", "sends", "sent", "share", "shares", "shared",
  "keep", "keeps", "kept", "show", "shows", "shown", "connect", "connects", "need", "needs", "needed", "required",
  // Where it is, and who has it.
  "printed", "posted", "displayed", "listed", "stuck", "taped", "pinned", "stored", "saved", "known", "provided", "available",
  "located", "found", "attached", "included", "managed", "held", "handled", "rotated", "renewed", "staff", "owner", "owners",
  "manager", "cashier", "counter", "reception", "front", "receipt", "router", "menu", "sticker", "desk",
]);
/** The ends of English's shortened words, after an apostrophe: "don't", "you're", "I'm", "we'll", "they've", "it'd". */
const SHORTENED: ReadonlySet<string> = new Set(["t", "re", "m", "ll", "ve", "d"]);
/** A character of a password that a word does not have: anything but a letter, a hyphen or an apostrophe. */
const NOT_WORDLIKE = /[^\p{L}\-'’]/u;
/** A web or an email address, which says where to go and is no password: what follows a scheme's colon ("//shop.com"),
 *  "www.", a domain with a path ("shop.com/reset"), or a name at a domain. */
const ADDRESS = /^(?:\/\/|www\.)|^(?:[\p{L}\d-]+\.)+\p{L}{2,}\/|^[^@\s]+@[^@\s]+\.\p{L}{2,}$/iu;
const LETTERS = /^\p{L}+$/u;
const DIGITS = /^\d+$/;
/** The spaces between the words of a value in quotes, the one token that holds any. */
const SPACES = /\s+/u;

/** The words as this file reads them: NFKC, so full-width letters, digits, colons and equals signs are their plain forms,
 *  and Thai digits as 0 to 9. */
function readable(text: string): string {
  return text.normalize("NFKC").replace(/[๐-๙]/gu, (d) => String(d.codePointAt(0)! - THAI_ZERO));
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** The Thai ID number's check: each of the first twelve digits times 13 down to 2, summed; the last digit is
 *  (11 - sum mod 11) mod 10. */
function thaiId(digits: string): boolean {
  if (digits.length !== THAI_ID) return false;
  let sum = 0;
  for (let i = 0; i < THAI_ID - 1; i++) sum += (digits.charCodeAt(i) - 48) * (THAI_ID - i);
  return (11 - (sum % 11)) % 10 === digits.charCodeAt(THAI_ID - 1) - 48;
}

/** Whether a number split after these digits is split as a card prints it: in fours (4-4-4-4, 4-4-4-4-3, and any of them
 *  run together), or after the 4th and the 10th (American Express's 4-6-5, Diners Club's 4-6-4). A number written whole
 *  has no splits, and is split as a card is. */
function cardSplits(splits: readonly number[]): boolean {
  return splits.every((at) => at % 4 === 0) || splits.every((at) => at === 4 || at === 10);
}

/** What the words straight before a number say it is: a reference (an order's, a parcel's), a tax ID, or nothing. Only
 *  the last `LABEL_WINDOW` characters before it are read. */
function labelBefore(text: string): "reference" | "tax" | null {
  const before = text.slice(-LABEL_WINDOW);
  if (TAX_BEFORE.test(before)) return "tax";
  return REFERENCE_BEFORE.test(before) ? "reference" : null;
}

/** A card or an ID number among the numbers in `text`. A number written in groups is read whole and in every stretch of
 *  its groups, so a card number followed by its expiry ("4111 1111 1111 1111 12 27") is still found, while one group is
 *  never cut. A stretch is a card's or an ID's only when it is split where theirs are, so a list of sizes or years is
 *  neither. The words before a number speak only for its first group, the number written straight after them. */
function numberKind(text: string): "card_number" | "id_number" | null {
  for (const run of text.matchAll(CARD_NUMBER)) {
    const groups = run[0].split(CARD_GAPS);
    const label = labelBefore(text.slice(0, run.index));
    for (let i = 0; i < groups.length; i++) {
      let digits = "";
      const splits: number[] = [];
      for (let j = i; j < groups.length && digits.length + groups[j]!.length <= CARD_MAX; j++) {
        if (j > i) splits.push(digits.length);
        digits += groups[j];
        // An order's or a parcel's number, written whole straight after the word that says so.
        if (i === 0 && j === 0 && label === "reference") continue;
        // A company's tax ID after the words naming one, whether written whole or in an ID's groups.
        const companyTax = i === 0 && label === "tax" && digits.startsWith("0");
        if (!companyTax && splits.every((at) => ID_SPLITS.has(at)) && thaiId(digits)) return "id_number";
        if (digits.length >= CARD_MIN && CARD_START.test(digits) && cardSplits(splits) && luhn(digits)) return "card_number";
      }
    }
  }
  return null;
}

/** Where `text` ends once the characters at its end that `strip` takes are left out, read back from the end one character at
 *  a time. A pattern anchored at the end ("[.,!?]+$") is tried again from every place before it, which takes the square of a
 *  long run of such characters (item 364b's review measured 0.8 seconds for 40,000); this reads each once. Every character
 *  these take is one UTF-16 unit, so half of a pair, an emoji's, is never taken. */
function endWithout(text: string, strip: (char: string) => boolean): number {
  let end = text.length;
  while (end > 0 && strip(text[end - 1]!)) end -= 1;
  return end;
}

/** `token` without the quotes, brackets and marks that close it (`CLOSES`). */
const withoutClosing = (token: string): string => token.slice(0, endWithout(token, (c) => CLOSES.has(c)));

/** A PIN's or a code's token without the quotes, brackets, spaces and marks around its digits (`BEFORE_DIGITS` and
 *  `AFTER_DIGITS`). */
function digitsWithin(token: string): string {
  const from = token.replace(BEFORE_DIGITS, "");
  return from.slice(0, endWithout(from, (c) => AFTER_DIGITS.has(c) || SPACE.test(c)));
}

/** Whether `token` ends in a mark that ends a phrase (`PHRASE_MARKS`), with only closing quotes after it. */
function endsWithPhraseMark(token: string): boolean {
  const end = endWithout(token, (c) => QUOTES_AFTER.has(c));
  return end > 0 && PHRASE_MARKS.has(token[end - 1]!);
}

/** Whether `token` is the password a password word gave: for a PIN or a code, 4 to 12 digits in any quotes or brackets
 *  (`digitsWithin`); for a password, anything in quotes, or four characters or more with a digit or a symbol in them,
 *  except a web or an email address ("password reset: shop.com/reset" says where to go). `plainWord`: a plain word counts
 *  as well, since it alone follows "is" or a colon and ends its phrase ("the wifi password is coffeelover"); with more
 *  after it, it is a sentence about a password ("the password is on the router"), and straight after the word, a kind of
 *  one ("password reset"). */
function isValue(token: string, value: "any" | "digits", plainWord: boolean): boolean {
  if (RUN.test(token)) return false;
  if (value === "digits") {
    const digits = digitsWithin(token);
    return DIGITS.test(digits) && digits.length >= MIN_CODE && digits.length <= MAX_CODE;
  }
  const core = withoutClosing(token.replace(OPENS, ""));
  if (!core || ADDRESS.test(core)) return false;
  // Anything in quotes is a password, pictures too (four animal faces in quotes after 'Wifi password:'), so this is read first.
  if (QUOTED.test(token)) return true;
  // Pictures alone without quotes say how the words feel and are typed as no password is ('Wifi password: ask the staff' and a
  // flag), though a flag or a thumb with a skin tone is four characters of symbols.
  if (PICTURES.test(core)) return false;
  if (core.length >= MIN_PASSWORD && NOT_WORDLIKE.test(core)) return true;
  return plainWord && core.length >= MIN_PASSWORD && LETTERS.test(core);
}

/** Where the sentence that `text` starts ends, or -1: the first `SENTENCE_END` that is not inside a value in quotes, which
 *  may hold one ('Password: "Hi. There"', '密码："阳光。灿烂"'). Values in quotes are the ones `TOKEN` finds, where a piece
 *  starts, so an apostrophe inside a word ("ask Mali's team. ...") hides no sentence's end. Pieces are read only until one
 *  stands past the end found. */
function sentenceEnd(text: string): number {
  let end = text.search(SENTENCE_END);
  if (end === -1) return -1;
  for (const piece of text.matchAll(TOKEN)) {
    if (piece.index > end) return end;
    const to = piece.index + piece[0].length;
    if (piece[1] === undefined || end >= to) continue;
    // The end found is inside this value in quotes: the sentence ends at the next one after it.
    const next = text.slice(to).search(SENTENCE_END);
    if (next === -1) return -1;
    end = to + next;
  }
  return end;
}

/** The words after a password word that its value may be in: up to the end of the sentence, and when that is the end of a
 *  line that ends in a colon or an equals sign, the next line with words on it, up to its own sentence's end. A sentence
 *  after that is never read. */
function valueSpan(tail: string): string {
  const end = sentenceEnd(tail);
  if (end === -1) return tail;
  const first = tail.slice(0, end);
  if (tail[end] !== "\n" || !MARK_ENDS_LINE.test(first)) return first;
  const rest = tail.slice(end + 1).replace(/^\s+/u, "");
  const next = sentenceEnd(rest);
  return `${first} ${next === -1 ? rest : rest.slice(0, next)}`;
}

/** Whether the quote straight after a password word closes a label the word stands in ('"PIN" is "4821"', '"wifi password"
 *  = ...', "「PIN」は...") rather than opening its value ('密码"阳光灿烂"'): a quote that only closes always does, and a
 *  straight quote does when the line up to the word has opened one and not closed it, an apostrophe inside a word ("the
 *  shop's 'PIN'") opening nothing. */
function closesLabel(upToWord: string, tail: string): boolean {
  const quote = tail[0];
  if (quote === undefined) return false;
  if (CLOSE_ONLY.test(quote)) return true;
  if (quote !== '"' && quote !== "'") return false;
  const line = upToWord.slice(upToWord.lastIndexOf("\n") + 1);
  let open = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== quote) continue;
    if (quote === "'" && WORD_CHAR.test(line[i - 1] ?? "") && WORD_CHAR.test(line[i + 1] ?? "")) continue;
    open = !open;
  }
  return open;
}

/** A word as the word lists hold it: in lower case, with a curly apostrophe written straight. */
const listed = (word: string): string => word.toLowerCase().replace(/’/gu, "'");

/** Whether `part` (one part of a plain word, between its hyphens) is a word of a sentence (`SENTENCE_WORDS`), or one shortened
 *  with an apostrophe: from such a word ("it's", "that's") or to an English ending ("don't", "you're"). "Mali's" is neither. */
function sentenceWord(part: string): boolean {
  const word = listed(part);
  if (SENTENCE_WORDS.has(word)) return true;
  const [stem = "", ...ends] = word.split("'");
  return ends.length > 0 && (SENTENCE_WORDS.has(stem) || ends.some((end) => SHORTENED.has(end)));
}

/** Whether the value at `tokens[i]` ends its phrase: it is the last of its sentence (`valueSpan`), it ends with a mark that ends
 *  a phrase ("coffeelover, ask the staff"), or what comes next is a word closing a sentence in Thai, Japanese or Korean
 *  (`CLOSING_WORD`) or only pictures (`PICTURES`: "coffeelover" and a smiling face). */
function endsPhrase(tokens: readonly string[], i: number): boolean {
  const next = tokens[i + 1];
  if (next === undefined || endsWithPhraseMark(tokens[i] ?? "")) return true;
  return CLOSING_WORD.test(next) || PICTURES.test(withoutClosing(next));
}

/** Whether the plain words from `tokens[start]` to the end of their phrase (`endsPhrase`) are a password of several words, a
 *  passphrase (item 364b: "Wifi password: correct horse battery staple"): at least `fewest` and at most `MAX_PHRASE_WORDS`
 *  words, each part of a word joined by hyphens counted ("correct-horse-battery-staple" is four), none a word of a sentence
 *  (`SENTENCE_WORDS`), the first not one that says what to do or where the password is (`LEADING_WORDS`), and
 *  `MIN_PASSWORD` characters or more in all, the spaces between them left out, as for one word. Words with anything else
 *  among them (a digit, a mark, Thai) are no passphrase here, though a word holding a digit or a mark is a password by
 *  itself (`isValue`). At most `MAX_PHRASE_WORDS` words are read, and each in one pass from either end (`OPENS` is anchored
 *  at its start, and `withoutClosing` reads back from its end), so this takes time in proportion to the words it reads,
 *  however long they are. */
function givesPhrase(tokens: readonly string[], start: number, fewest: number): boolean {
  let words = 0;
  let length = 0;
  for (let i = start; i < tokens.length; i++) {
    const core = withoutClosing((tokens[i] ?? "").replace(OPENS, ""));
    if (!PLAIN_WORD.test(core)) return false;
    const parts = core.split("-");
    words += parts.length;
    if (words > MAX_PHRASE_WORDS) return false;
    if (parts.some(sentenceWord) || (i === start && LEADING_WORDS.has(listed(parts[0] ?? "")))) return false;
    length += core.length;
    if (endsPhrase(tokens, i)) return words >= fewest && length >= MIN_PASSWORD;
  }
  return false;
}

/** Whether the words after a password word (`tail`, with the line up to the word in `upToWord`), up to the end of its
 *  sentence, give the password. Its value is looked for straight after the word, straight after "is" and the like, and
 *  anywhere after a colon or an equals sign, which say that what follows is the value ("wifi password: sunny day 2026"), on
 *  the next line too when the colon ends a line (`valueSpan`). A possessive straight after the word is a link, and a quote
 *  closing the label the word stands in is no part of the value (`closesLabel`). Several plain words straight after a colon,
 *  an equals sign or a link that joins a value are one password when no word of a sentence is among them (`givesPhrase`).
 *  A sentence about passwords ("never ask a customer for their password", "change the password every 3 months", "wifi
 *  password: ask the staff") gives none. */
function givesPassword(upToWord: string, tail: string, value: "any" | "digits"): boolean {
  const possessive = POSSESSIVE.exec(tail)?.[0];
  const rest = possessive ? tail.slice(possessive.length) : closesLabel(upToWord, tail) ? tail.slice(1) : tail;
  const tokens = [...(possessive ? [possessive] : []), ...(valueSpan(rest).match(TOKEN) ?? [])];
  // Where the token stands: straight after the word, after a link, after a mark, or none of these (not looked at).
  let after: "next" | "link" | "mark" | null = "next";
  // The token comes straight after a link or a mark.
  let joined = false;
  for (let i = 0; i < tokens.length && i < MAX_WORDS_TO_VALUE; i++) {
    const token = tokens[i] ?? "";
    const alone = endsPhrase(tokens, i);
    if (after !== null && isValue(token, value, joined && alone)) return true;
    // A PIN or a code is digits, so only a password is ever several words.
    const fewest = after === "mark" ? MIN_PHRASE_AFTER_MARK : MIN_PHRASE_AFTER_LINK;
    if (joined && value === "any" && givesPhrase(tokens, i, fewest)) return true;
    // After a mark every word is looked at, so those in quotes are too: a code among other words in quotes is still one
    // ('PIN: "4821 for the door"'), as it is without them. Straight after the word or a link, a value in quotes is read
    // whole, so 'Pin "Christmas 2026 sale" to the top' gives none.
    if (after === "mark" && value === "digits" && SPACES.test(token) && token.split(SPACES).some((word) => isValue(word, value, false))) {
      return true;
    }
    if (token === ":" || token === "=") {
      after = "mark";
      joined = true;
      continue;
    }
    joined = false;
    if (after === "mark") continue;
    const lower = token.toLowerCase();
    const links = LATIN_LINKS.has(lower) || (RUN.test(token) && RUN_LINK.test(token));
    after = links ? "link" : null;
    joined = links && !WEAK_LINKS.has(lower);
  }
  return false;
}

/** Digits as one number wherever they are split by spaces or dashes ("OTP 123 456" is "OTP 123456"), for reading a
 *  password's value. */
function joinNumbers(text: string): string {
  return text.replace(NUMBER, (number) => number.split(GAPS).join(""));
}

/** The kind of private thing `text` looks like it holds, or null. Callers keep `text` short (the package refuses a fact
 *  over `MAX_TEXT` characters before asking), so every scan here is bounded by it. */
export function privateKind(text: string): PrivateKind | null {
  const read = readable(text);
  const number = numberKind(read);
  if (number) return number;
  const joined = joinNumbers(read);
  for (const { words, value } of PASSWORD_WORDS) {
    for (const word of joined.matchAll(words)) {
      const end = word.index + word[0].length;
      if (givesPassword(joined.slice(0, end), joined.slice(end), value)) return "password";
    }
  }
  return null;
}
