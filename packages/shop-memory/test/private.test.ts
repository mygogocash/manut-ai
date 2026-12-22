// What memory never keeps (item 364): each shape the matcher must take, and each it must let through. The numbers are
// made up: the cards are the networks' published test numbers, and the ID numbers were built to pass or fail the check.
// Each case is named for its shape, never by its words, and asserts only the kind, so a failure prints no number.
import { describe, expect, it } from "vitest";
import { privateKind, type PrivateKind } from "../src/private";

type Case = { name: string; text: string; kind: PrivateKind | null };

const cards: Case[] = [
  { name: "16 digits together", text: "Pay with 4111111111111111", kind: "card_number" },
  { name: "16 digits in fours split by spaces", text: "4111 1111 1111 1111", kind: "card_number" },
  { name: "16 digits split by dashes", text: "5555-5555-5555-4444", kind: "card_number" },
  { name: "15 digits grouped 4-6-5", text: "Amex 3782 822463 10005", kind: "card_number" },
  { name: "16 digits of another network", text: "JCB 3530111333300000", kind: "card_number" },
  { name: "13 digits, the fewest", text: "4222222222222", kind: "card_number" },
  { name: "19 digits, the most", text: "6222 0200 0000 0000 000", kind: "card_number" },
  { name: "Thai digits", text: "บัตร ๔๑๑๑ ๑๑๑๑ ๑๑๑๑ ๑๑๑๑", kind: "card_number" },
  { name: "full-width digits and dashes", text: "カード ４１１１－１１１１－１１１１－１１１１", kind: "card_number" },
  { name: "followed by its expiry in the same groups", text: "4111 1111 1111 1111 12 27", kind: "card_number" },
  { name: "dashes with spaces around them", text: "4111 - 1111 - 1111 - 1111", kind: "card_number" },
  { name: "non-breaking spaces", text: "4111 1111 1111 1111", kind: "card_number" },
  { name: "the Japanese long vowel mark as a dash", text: "4111ー1111ー1111ー1111", kind: "card_number" },
  { name: "in the middle of a sentence", text: "ลูกค้าโอนผ่านบัตร 4111-1111-1111-1111 แล้ว", kind: "card_number" },
  { name: "split by full stops", text: "4111.1111.1111.1111", kind: "card_number" },
  { name: "two groups of eight", text: "41111111 11111111", kind: "card_number" },
  // An order number is never written in a card's groups, so the word before it does not keep it.
  { name: "an order word before a number split as a card", text: "Order 4111 1111 1111 1111", kind: "card_number" },
  { name: "15 digits from a card's start with no word saying they are an order's", text: "512345678901232 for the deposit", kind: "card_number" },
];

const ids: Case[] = [
  { name: "a Thai ID together", text: "เลขบัตร 1234567890121", kind: "id_number" },
  { name: "a Thai ID written 1-2345-67890-12-1", text: "1-2345-67890-12-1", kind: "id_number" },
  { name: "a Thai ID in spaces", text: "ID 1 2345 67890 12 1", kind: "id_number" },
  { name: "a Thai ID in Thai digits", text: "๑-๒๓๔๕-๖๗๘๙๐-๑๒-๑", kind: "id_number" },
  { name: "a Thai ID of an older card (3)", text: "3100500123458", kind: "id_number" },
  { name: "a Thai ID with its last groups run together", text: "1-2345-67890-121", kind: "id_number" },
  // A stateless person's ID starts with 0 as a company's tax ID does: with no word naming a tax ID, refused in doubt.
  { name: "13 digits from 0 that pass the check, with no word naming a tax ID", text: "0105556012341 is on file", kind: "id_number" },
  // A person's tax ID is their ID number, which starts from 1 to 8.
  { name: "a person's tax ID", text: "Tax ID 1234567890121", kind: "id_number" },
  // The kept order number below, with no word saying it is one.
  { name: "an order's 13 digits that pass the check, with no word saying so", text: "2512110004560 ships on Monday", kind: "id_number" },
];

const passwords: Case[] = [
  { name: "after a colon", text: "Admin password: hunter2", kind: "password" },
  { name: "after 'is', with digits and a mark", text: "The Shopee password is Shopee2026!", kind: "password" },
  { name: "straight after the word", text: "password hunter2", kind: "password" },
  { name: "glued to the word", text: "password1234", kind: "password" },
  { name: "after words saying which password, then 'is'", text: "The password for the admin page is Shop2026", kind: "password" },
  { name: "one plain word after 'is' ending the sentence", text: "The wifi password is coffeelover", kind: "password" },
  { name: "one plain word after 'is' ending its phrase", text: "The wifi password is coffeelover, ask staff for a new one", kind: "password" },
  { name: "a short word in quotes", text: "The password is \"sun\" for now", kind: "password" },
  { name: "after an equals sign", text: "pwd=letmein", kind: "password" },
  { name: "after a colon, a later word with digits", text: "Wifi password: sunny day 2026", kind: "password" },
  { name: "a full stop inside the password", text: "Password: Shop.2026", kind: "password" },
  { name: "after a possessive", text: "The password's hunter2", kind: "password" },
  { name: "a passcode of digits", text: "Passcode 0000", kind: "password" },
  { name: "a Wi-Fi key", text: "Wi-Fi key: cafe2026", kind: "password" },
  { name: "full-width letters and colon", text: "ｐａｓｓｗｏｒｄ：ａｂｃ１２３", kind: "password" },
  { name: "a PIN", text: "ATM PIN 4821", kind: "password" },
  { name: "a PIN code after 'is'", text: "Pin code is 4821", kind: "password" },
  { name: "a one-time code split in threes", text: "OTP 123 456", kind: "password" },
  { name: "a door code", text: "The back door code is 4821", kind: "password" },
  { name: "Thai: after คือ", text: "รหัสผ่านคือ abc123", kind: "password" },
  { name: "Thai: after a colon", text: "รหัสผ่าน: 1234", kind: "password" },
  { name: "Thai: glued to the word", text: "รหัสผ่าน1234", kind: "password" },
  { name: "Thai: words saying which, then คือ", text: "รหัสผ่านของเพจคือ Shop2026", kind: "password" },
  { name: "Thai: the wifi password", text: "รหัส wifi คือ cafe2026", kind: "password" },
  { name: "Thai: the wifi password in Thai", text: "รหัสไวไฟ 12345678", kind: "password" },
  { name: "Thai: an ATM PIN in Thai digits", text: "รหัส ATM ๑๒๓๔", kind: "password" },
  { name: "Thai: a one-time code", text: "รหัส OTP คือ 123456", kind: "password" },
  { name: "Thai: the word borrowed from English", text: "พาสเวิร์ด: abcd1234", kind: "password" },
  { name: "Japanese: in quotes after は", text: "パスワードは「cafe2026」です", kind: "password" },
  { name: "Japanese: half-width katakana", text: "ﾊﾟｽﾜｰﾄﾞ: abc123", kind: "password" },
  { name: "Japanese: a PIN after は", text: "暗証番号は1234です", kind: "password" },
  { name: "Korean: after 는", text: "비밀번호는 1234입니다", kind: "password" },
  { name: "Korean: after a colon", text: "와이파이 비밀번호: cafe2026", kind: "password" },
  { name: "Chinese: after 是", text: "密码是abc123", kind: "password" },
  { name: "Chinese: after a full-width colon", text: "WiFi密码：88888888", kind: "password" },
  { name: "Chinese: a verification code", text: "验证码 123456", kind: "password" },
  { name: "after the short 'pw'", text: "pw: Shop2026", kind: "password" },
  { name: "Thai: a device's passcode", text: "รหัสเข้าเครื่อง 1234", kind: "password" },
  { name: "Thai: a lock code, words saying which, then a colon", text: "รหัสล็อคประตูหลังร้าน: 4821", kind: "password" },
  { name: "Thai: the admin password after คือ", text: "รหัสแอดมินคือ Shop2026", kind: "password" },
  { name: "in quotes, holding a colon", text: 'Password: "ab:cd"', kind: "password" },
  { name: "a phrase in quotes after 'is'", text: 'The wifi password is "sunny day"', kind: "password" },
  { name: "Chinese: in quotes after a full-width colon", text: '密码："阳光灿烂"', kind: "password" },
  { name: "Japanese: in corner brackets after a full-width colon", text: "パスワード：「さくら」", kind: "password" },
  { name: "Thai: in quotes after a colon", text: 'รหัสผ่าน: "สวัสดีครับ"', kind: "password" },
  { name: "on the next line after a colon", text: "Password:\nhunter2", kind: "password" },
  { name: "a plain word on the next line after a colon", text: "Wifi password:\ncoffeelover", kind: "password" },
  { name: "after words saying which, a colon, and a blank line", text: "Password for the admin page:\r\n\r\nShop2026", kind: "password" },
  { name: "a PIN on the next line after an equals sign", text: "PIN =\n4821", kind: "password" },
  { name: "Chinese: on the next line after a full-width colon", text: "密码：\n阳光2026", kind: "password" },
  { name: "after 'will be', with digits", text: "From Monday the wifi password will be Cafe2027", kind: "password" },
  { name: "after a possessive, in quotes", text: 'The PIN\'s "4821"', kind: "password" },
  { name: "the word in quotes, then 'is' and the value in quotes", text: '"PIN" is "4821"', kind: "password" },
  { name: "the word in quotes and a colon, as code writes it", text: '"PIN": "4821"', kind: "password" },
  { name: "the word in single quotes and a colon", text: "'pin': '4821'", kind: "password" },
  { name: "words saying which in quotes, then 'is'", text: 'The "wifi password" is "Cafe 2026"', kind: "password" },
  { name: "a full stop and a space inside the quotes", text: 'Password: "Hi. There"', kind: "password" },
  { name: "Chinese: a full stop inside the quotes", text: '密码："阳光。灿烂"', kind: "password" },
  { name: "Japanese: a full stop inside the corner brackets", text: "パスワードは「さくら。もも」です", kind: "password" },
  // A quote inside the value with no Latin letter or digit after it closes the value, and the full stop after it then ends the
  // sentence: the words are refused for what the quotes held up to it (CodeRabbit on #1168).
  { name: "an escaped quote, then a full stop, inside the quotes", text: 'Password: "Sun\\". Day 2026"', kind: "password" },
  { name: "a quote before a space, then a full stop, inside the quotes", text: 'Password: "Sun" Day. 2026"', kind: "password" },
  { name: "a quote straight after the opening one, then a full stop", text: 'Password: "". Day 2026"', kind: "password" },
  { name: "a mark straight after the opening quote, then a quote and a full stop", text: 'Password: "!". Day 2026"', kind: "password" },
  // A quote that closes, straight after the opening quote, is the value's first mark unless it closes that quote's own pair
  // (CodeRabbit on #1168), and Swedish and Finnish open a quote with the mark that closes it.
  { name: "a curly apostrophe straight after the opening quote", text: 'Password: "’Tis the season"', kind: "password" },
  { name: "a curly apostrophe straight after the opening quote, then a new sentence", text: 'Password: "’Tis the season". Day 2026', kind: "password" },
  { name: "Thai: a curly apostrophe straight after the opening quote", text: 'รหัสผ่าน: "’Tis the season"', kind: "password" },
  { name: "a curly apostrophe and a space straight after the opening quote", text: 'Password: "’ sunny day"', kind: "password" },
  { name: "in curly apostrophes on both sides", text: "Password: ’sunny day’", kind: "password" },
  { name: "a PIN in curly apostrophes on both sides", text: "PIN: ’4821’", kind: "password" },
  { name: "a PIN in closing double quotes on both sides", text: "PIN: ”4821”", kind: "password" },
  { name: "a PIN after a curly apostrophe inside the quotes", text: 'PIN: "’4821"', kind: "password" },
  { name: "a PIN in curly apostrophes after a possessive", text: "The PIN’s ’4821’", kind: "password" },
  { name: "a word in curly apostrophes after a colon, as one in straight quotes is", text: "Password: rock ’n’ roll", kind: "password" },
  // A PIN's digits are read inside any quotes, and after a colon among other words in quotes too.
  { name: "a PIN in German quotes", text: "PIN: „4821“", kind: "password" },
  { name: "a PIN in Danish quotes", text: "PIN: »4821«", kind: "password" },
  { name: "a PIN in guillemets with spaces inside, as French writes them", text: "PIN : « 4821 »", kind: "password" },
  { name: "a PIN in guillemets with spaces inside, after 'is'", text: "The PIN is « 4821 »", kind: "password" },
  { name: "a PIN among other words in quotes after a colon", text: 'PIN: "4821 for the door"', kind: "password" },
  { name: "a PIN after a curly apostrophe and a space inside the quotes, with more words", text: 'PIN: "’ 4821 and more"', kind: "password" },
];

// Item 364b: a password of several plain words without quotes, a passphrase, read where one plain word is (after a colon, an
// equals sign or "is" and the like) when no word of a sentence is among them.
const phrases: Case[] = [
  { name: "several plain words after a colon", text: "Wifi password: correct horse battery staple", kind: "password" },
  { name: "two plain words after a colon", text: "Wifi password: sunflower meadow", kind: "password" },
  { name: "several plain words after an equals sign", text: "Password = blue sky morning", kind: "password" },
  { name: "several plain words after 'is'", text: "The wifi password is correct horse battery staple", kind: "password" },
  { name: "several plain words after a possessive", text: "The password's correct horse battery staple", kind: "password" },
  { name: "three plain words after 'was'", text: "The old password was purple monkey dishwasher", kind: "password" },
  { name: "words joined by hyphens after a colon", text: "Wifi password: unsigned-subway-crane", kind: "password" },
  { name: "words joined by hyphens after 'is'", text: "The wifi password is correct-horse-battery-staple", kind: "password" },
  { name: "several words in capitals", text: "WIFI PASSWORD: CORRECT HORSE BATTERY STAPLE", kind: "password" },
  { name: "several words in title case after the word for a passphrase", text: "Passphrase: Correct Horse Battery Staple", kind: "password" },
  { name: "several words, then a full stop", text: "Wifi password: correct horse battery staple.", kind: "password" },
  { name: "several words, then an exclamation mark", text: "Admin password: purple monkey dishwasher!", kind: "password" },
  { name: "several words ending their phrase at a comma", text: "Wifi password: correct horse battery staple, ask staff if it fails", kind: "password" },
  { name: "several words in brackets", text: "Wifi password: (correct horse battery staple)", kind: "password" },
  { name: "several words on the next line after a colon", text: "Wifi password:\ncorrect horse battery staple", kind: "password" },
  { name: "several words after a colon and a blank line", text: "Password:\r\n\r\ncorrect horse battery staple", kind: "password" },
  { name: "two words, then a new line", text: "Wifi password: correct horse\nbattery staple", kind: "password" },
  { name: "several words after words saying which, then a colon", text: "The password for the admin page: correct horse battery staple", kind: "password" },
  { name: "several words after a word in brackets and a colon", text: "Wifi password (guests): sunny day beach", kind: "password" },
  { name: "a word with an apostrophe among several", text: "Wifi password: Mali's lucky cat", kind: "password" },
  { name: "several words after a Wi-Fi key word", text: "Wi-Fi key: correct horse battery staple", kind: "password" },
  { name: "several words after 'pw'", text: "pw: correct horse battery staple", kind: "password" },
  { name: "Thai: several words after a colon", text: "รหัสไวไฟ: correct horse battery staple", kind: "password" },
  { name: "Thai: several words after คือ", text: "รหัสผ่านคือ correct horse battery staple", kind: "password" },
  { name: "Thai: several words after a space and คือ", text: "รหัสไวไฟ คือ purple monkey dishwasher", kind: "password" },
  { name: "Thai: several words, then a polite word", text: "รหัสไวไฟคือ correct horse battery staple ค่ะ", kind: "password" },
  { name: "Thai: one plain word, then a polite word", text: "รหัสไวไฟคือ coffeelover ค่ะ", kind: "password" },
  { name: "Thai: one plain word, then two polite words", text: "รหัสไวไฟคือ coffeelover นะคะ", kind: "password" },
  { name: "Thai: several words, then the polite words ครับผม", text: "รหัสไวไฟคือ correct horse battery staple ครับผม", kind: "password" },
  { name: "Thai: one plain word, then the polite words ครับผม", text: "รหัสไวไฟคือ coffeelover ครับผม", kind: "password" },
  { name: "several words, then a picture", text: "Wifi password: correct horse battery staple 😊", kind: "password" },
  { name: "several words, then a picture and a full stop", text: "Wifi password: correct horse battery staple 😊.", kind: "password" },
  { name: "several words, then a picture made of two characters", text: "Wifi password: correct horse battery staple ❤️", kind: "password" },
  { name: "several words after 'is', then a thumb with a skin tone", text: "The wifi password is correct horse battery staple 👍🏽", kind: "password" },
  { name: "one plain word, then a picture", text: "Wifi password: coffeelover 😊", kind: "password" },
  // The comma after the picture is no part of it: the picture is read without the marks that close it (`withoutClosing`).
  { name: "several words, then a picture with a comma, then more words", text: "Wifi password: correct horse battery staple 😊, ask Mali if it fails", kind: "password" },
  { name: "Japanese: several words after は, then です", text: "パスワードは correct horse battery staple です", kind: "password" },
  { name: "Japanese: one plain word after は, then です", text: "パスワードは cafe です", kind: "password" },
  { name: "Korean: several words after a colon", text: "비밀번호: correct horse battery staple", kind: "password" },
  { name: "Korean: several words after 는, then 입니다", text: "비밀번호는 correct horse battery 입니다", kind: "password" },
  { name: "Korean: one plain word, then 예요", text: "비밀번호는 coffeelover예요", kind: "password" },
  { name: "Chinese: several words after 是", text: "密码是 correct horse battery staple", kind: "password" },
  { name: "Chinese: several words after a full-width colon", text: "密码：correct horse battery staple", kind: "password" },
];

// Item 364b: sentences about a password that have several plain words after a colon or "is", which the words among them tell
// apart from a passphrase.
const sentences: Case[] = [
  { name: "who to ask, with no article", text: "Wifi password: ask staff", kind: null },
  { name: "where it is printed", text: "Wifi password: printed on your receipt", kind: null },
  { name: "where it is, in two words", text: "Wifi password: front desk", kind: null },
  { name: "where it is, after 'is'", text: "The wifi password is written on the board", kind: null },
  { name: "how often it changes", text: "Wifi password: changes every Monday", kind: null },
  { name: "how often it changes, in two words", text: "Wifi password: changes monthly", kind: null },
  { name: "that none is needed", text: "Wifi password: not needed", kind: null },
  { name: "that it is the same as before", text: "Wifi password: same as last year", kind: null },
  { name: "who may use it", text: "Wifi password: customers only", kind: null },
  { name: "a rule for passwords after a colon", text: "Password policy: minimum eight characters", kind: null },
  { name: "what to do about a forgotten password", text: "Forgot password: contact support", kind: null },
  { name: "who resets a lost one", text: "Lost password: owner resets it", kind: null },
  { name: "a shortened 'do not' among the words", text: "Wifi password: don't share it", kind: null },
  { name: "a shortened 'there is' among the words", text: "Wifi password: there's none", kind: null },
  { name: "a word naming a desk, joined by a hyphen", text: "Wifi password: check-in desk", kind: null },
  // Each of these four holds no word of a sentence but the one its gate reads, so each fails when that gate is taken out: an
  // English ending after the apostrophe (`SHORTENED`), a word of a sentence before it, one part of a hyphenated word, and a
  // curly apostrophe read as a straight one (`listed`).
  { name: "a shortened 'do not', with no other word of a sentence", text: "Wifi password: don't know", kind: null },
  { name: "a shortened 'that is', with no other word of a sentence", text: "Wifi password: that's secret", kind: null },
  { name: "a word of a sentence joined by a hyphen", text: "Wifi password: walk-in customers", kind: null },
  { name: "a shortened word with a curly apostrophe", text: "Wifi password: don’t know", kind: null },
  { name: "how often it is looked at, in one word", text: "Password expiry: quarterly review", kind: null },
  { name: "every two weeks, in one word", text: "Password expiry: biweekly review", kind: null },
  { name: "every two weeks, in British English", text: "Password expiry: fortnightly review", kind: null },
  { name: "pictures after who to ask", text: "Wifi password: ask the staff 😊", kind: null },
  // A flag and a skin tone are four characters of symbols each, which read as a password before item 364b.
  { name: "a flag after who to ask", text: "Wifi password: ask the staff 🇹🇭", kind: null },
  { name: "a thumb with a skin tone after who to ask", text: "Wifi password: ask the staff 👍🏽", kind: null },
  // A family is pictures joined by joiners (U+200D), and England's flag a black flag with tag characters after it that spell
  // the region and end it (U+E0067 to U+E007F). Each is written here by its code points, as the joiners and the tags are not seen.
  { name: "a family of pictures joined by joiners after who to ask", text: "Wifi password: ask the staff \u{1F468}\u200D\u{1F469}\u200D\u{1F467}", kind: null },
  { name: "a region's flag after who to ask", text: "Wifi password: ask the staff \u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}", kind: null },
  { name: "two words after 'is' saying what it is like", text: "The password is case sensitive", kind: null },
  { name: "how hard it is to guess", text: "The password is hard to guess", kind: null },
  { name: "a PIN word, then words", text: "PIN: ask the manager", kind: null },
  // A PIN or a code is digits, so plain words after one are never one: here a post to pin.
  { name: "pinning a post, with plain words after a colon", text: "Pin: summer sale banner", kind: null },
  { name: "a door code word, then how often it changes", text: "Door code: changes weekly", kind: null },
  { name: "asking the owner to reset a password", text: "Ask owner to reset password", kind: null },
  { name: "not to share a password", text: "Don't share password", kind: null },
  { name: "Japanese: an English word the sentence goes on after", text: "パスワードは Settings で変えます", kind: null },
  { name: "Japanese: an English word after a colon, the sentence going on in Japanese", text: "パスワード: Settings で変えます", kind: null },
  { name: "Thai: one word, then Thai the sentence goes on in", text: "รหัสไวไฟ: guest ถามพนักงาน", kind: null },
  { name: "Thai: where it is, then a polite word", text: "รหัสไวไฟ: front desk ค่ะ", kind: null },
];

const kept: Case[] = [
  { name: "a phone number", text: "Call us on 081-234-5678", kind: null },
  { name: "a phone number with the country code", text: "WhatsApp +66 81 234 5678", kind: null },
  { name: "two phone numbers", text: "Call 02 123 4567 or 081 234 5678", kind: null },
  { name: "two phone numbers split only by spaces", text: "Phones 02 123 4567 081 234 5678", kind: null },
  // These order and parcel numbers pass the ID check or the Luhn check (the same digits are refused above with no word
  // before them): the word straight before each says what it is.
  { name: "a 13-digit order number", text: "Order 2512110004560 ships on Monday", kind: null },
  { name: "a 15-digit order number", text: "Lazada order 512345678901232", kind: null },
  { name: "an order number after 'Order no.'", text: "Order no. 2512110004560", kind: null },
  { name: "a tracking number after a colon", text: "Tracking number: 512345678901232", kind: null },
  { name: "a number after #", text: "Wholesale #2512110004560", kind: null },
  { name: "an order number with a count after it", text: "Order 2512110004560 12 pieces", kind: null },
  { name: "Thai: an order number", text: "เลขที่คำสั่งซื้อ 2512110004560", kind: null },
  { name: "Thai: a parcel number", text: "เลขพัสดุ: 512345678901232", kind: null },
  { name: "Japanese: an order number", text: "注文番号：2512110004560", kind: null },
  { name: "Korean: an order number", text: "주문번호 2512110004560", kind: null },
  { name: "Chinese: an order number", text: "订单号：2512110004560", kind: null },
  // Every company's tax ID starts with 0 and is printed on its tax invoices.
  { name: "a company's tax ID after a word naming it", text: "Tax ID 0105556012341, print it on invoices", kind: null },
  { name: "Thai: a company's tax ID in an ID's groups", text: "เลขประจำตัวผู้เสียภาษี 0-1055-56012-34-1", kind: null },
  // Each of these passes the Luhn check or the ID check: how its digits are split, or how it starts, keeps it.
  { name: "a list of years", text: "Best sellers in 2015 2016 2017 2018", kind: null },
  { name: "a list of sizes", text: "Sizes 36 37 38 39 40 41 42 43", kind: null },
  { name: "prices in satang", text: "Prices in satang: 429000 78300 395000", kind: null },
  { name: "16 digits split as a card from no network's start", text: "1111 2222 3333 4444", kind: null },
  { name: "13 digits that pass the ID check, split as no ID is", text: "Call 0812-345-678-120", kind: null },
  { name: "a 12-digit tracking number", text: "Tracking 123456789012", kind: null },
  { name: "a price", text: "Candles cost ฿1,290.50", kind: null },
  { name: "a Thai price", text: "ราคา 1,290 บาท ส่งฟรีเมื่อซื้อครบ 500", kind: null },
  { name: "dates", text: "Closed from 2026-12-24 to 2027-01-02, open again 03/01/2027", kind: null },
  { name: "a Thai date in Thai digits", text: "ปิดร้าน ๒๔ ธ.ค. ๒๕๖๙", kind: null },
  { name: "opening hours", text: "Open 10:00-20:00 every day", kind: null },
  { name: "13 digits written as a Thai ID whose check digit fails", text: "1-2345-67890-12-3", kind: null },
  { name: "16 digits that fail the Luhn check", text: "4111 1111 1111 1112", kind: null },
  { name: "a Thai bank account number", text: "KBank 123-4-56789-0", kind: null },
  { name: "a sentence about passwords", text: "Never ask a customer for their password or OTP.", kind: null },
  { name: "how often to change a password", text: "Change the password every 3 months", kind: null },
  { name: "how long a password must be", text: "Password must be at least 8 characters", kind: null },
  { name: "where the password is", text: "The wifi password is on the back of the router", kind: null },
  { name: "who to ask for the password", text: "Wifi password: ask the staff", kind: null },
  { name: "passwords in general", text: "Passwords are reset every month", kind: null },
  { name: "a kind of password", text: "Password reset links last a day", kind: null },
  { name: "the word, then a new sentence", text: "We reset the password. Shop2026 is this year's theme.", kind: null },
  { name: "a password reset address", text: "Password reset link: https://shop.com/reset", kind: null },
  { name: "a password reset path", text: "Password reset link: shop.com/reset", kind: null },
  { name: "an email address for password help", text: "Password help: help@shop.com", kind: null },
  { name: "Thai: never ask for a password or OTP", text: "ห้ามขอรหัสผ่านหรือ OTP จากลูกค้า", kind: null },
  { name: "Thai: how long a password must be", text: "รหัสผ่านต้องมีอย่างน้อย 8 ตัว", kind: null },
  { name: "Thai: a product code", text: "รหัสสินค้า A1234 ราคา 90 บาท", kind: null },
  { name: "Thai: a postal code", text: "รหัสไปรษณีย์ 10110", kind: null },
  { name: "Thai: a discount code", text: "ใช้รหัสส่วนลด SALE2026 ลด 10%", kind: null },
  { name: "a discount code", text: "Discount code SALE2026 gives 10% off", kind: null },
  { name: "pinning a post", text: "Pin 3 posts to the top of the page", kind: null },
  { name: "a word with 'pin' inside it", text: "Spinach costs 40 baht a bunch", kind: null },
  { name: "Japanese: please change the password", text: "パスワードを変更してください", kind: null },
  { name: "Korean: do not ask customers for passwords", text: "비밀번호를 고객에게 묻지 마세요", kind: null },
  { name: "Chinese: do not ask customers for passwords", text: "不要向客户索要密码", kind: null },
  { name: "an apostrophe after the word, and another later", text: "The password's on the router's shelf", kind: null },
  { name: "a curly apostrophe after the word, and another later", text: "The password’s on the router’s shelf", kind: null },
  { name: "the word in quotes, naming a field", text: 'The "password" field must not be empty', kind: null },
  { name: "where to type it, in quotes", text: 'Type your password in "Settings"', kind: null },
  { name: "Thai: the word in quotes", text: 'อย่าบอก "รหัสผ่าน" กับใคร', kind: null },
  { name: "a colon ending a line, then a sentence about it", text: "Never share your password:\nask the staff to reset it.", kind: null },
  { name: "a colon ending a line, then where to find it", text: "Wifi password:\nSee the sign by the till", kind: null },
  { name: "what happens to passwords, after 'be'", text: "Passwords must be changed.", kind: null },
  { name: "a field that must not be blank", text: "The password field can't be blank", kind: null },
  { name: "a season pass and its year", text: "A season pass for 2026 costs 1,500 baht", kind: null },
  { name: "a sign-in pair with no word naming a password", text: "login admin / Shop2026", kind: null },
  { name: "the word in quotes, then words in quotes later", text: 'The "password" field shows "Forgot it?"', kind: null },
  { name: "an apostrophe in a word, then a new sentence with words in quotes", text: "Password: ask Mali's team. 'Shop2026' is the cat's name.", kind: null },
  { name: "a curly apostrophe in a word, then a new sentence with words in curly apostrophes", text: "Password: ask Mali’s team. ’Shop2026’ is the cat’s name.", kind: null },
  { name: "a path with guillemets between its steps", text: "Account » Password » Reset » Confirm", kind: null },
  { name: "pinning a post whose name in quotes holds a year", text: 'Pin "Christmas 2026 sale" to the top of the page', kind: null },
  { name: "quotes with nothing in them", text: 'Password: ""', kind: null },
  { name: "Japanese: corner brackets with nothing in them, then words in brackets", text: "「パスワード」は「」です。「設定」で変えます", kind: null },
  { name: "Chinese: quotes with nothing in them, then words in quotes", text: "密码是“”。请在“设置”里改", kind: null },
  { name: "Swedish: curly apostrophes with nothing in them", text: "Password: ’’", kind: null },
  { name: "curly quotes with nothing in them, then words", text: "Password: “” (none set yet)", kind: null },
];

describe("privateKind", () => {
  it.each(cards)("finds a card number: $name", ({ text, kind }) => expect(privateKind(text)).toBe(kind));
  it.each(ids)("finds an ID number: $name", ({ text, kind }) => expect(privateKind(text)).toBe(kind));
  it.each(passwords)("finds a password: $name", ({ text, kind }) => expect(privateKind(text)).toBe(kind));
  it.each(kept)("keeps $name", ({ text, kind }) => expect(privateKind(text)).toBe(kind));
  it.each(phrases)("finds a password of several words: $name", ({ text, kind }) => expect(privateKind(text)).toBe(kind));
  it.each(sentences)("keeps a sentence of several words: $name", ({ text, kind }) => expect(privateKind(text)).toBe(kind));
});

describe("privateKind's limits for a password of several words (item 364b)", () => {
  it("reads two plain words after a colon or an equals sign, and three after 'is' and the like", () => {
    expect(privateKind("Wifi password: coffee lover")).toBe("password");
    expect(privateKind("Wifi password = coffee lover")).toBe("password");
    expect(privateKind("The wifi password is coffee lover")).toBeNull();
    expect(privateKind("The wifi password is coffee lover forever")).toBe("password");
    expect(privateKind("The wifi password is coffee-lover")).toBeNull();
    expect(privateKind("The wifi password is coffee-lover-forever")).toBe("password");
    expect(privateKind("รหัสไวไฟคือ coffee lover")).toBeNull();
    expect(privateKind("รหัสไวไฟคือ coffee lover forever")).toBe("password");
  });
  it("reads at most eight words, written apart or joined by hyphens", () => {
    const eight = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"];
    expect(privateKind(`Wifi password: ${eight.join(" ")}`)).toBe("password");
    expect(privateKind(`Wifi password: ${[...eight, "india"].join(" ")}`)).toBeNull();
    expect(privateKind(`Wifi password: ${eight.join("-")}`)).toBe("password");
    expect(privateKind(`Wifi password: ${[...eight, "india"].join("-")}`)).toBeNull();
    expect(privateKind(`Wifi password: ${eight.slice(0, 4).join("-")} ${eight.slice(4).join(" ")}`)).toBe("password");
    expect(privateKind(`Wifi password: ${eight.slice(0, 4).join("-")} ${[...eight.slice(4), "india"].join(" ")}`)).toBeNull();
  });
  it("takes four characters or more in all, as for one word", () => {
    expect(privateKind("Wifi password: ab c")).toBeNull();
    expect(privateKind("Wifi password: ab cd")).toBe("password");
    expect(privateKind("Wifi password: b-c")).toBeNull();
    expect(privateKind("Wifi password: bc-d")).toBe("password");
  });
  it("reads only the first word for what to do or where it is, and every word for one of a sentence", () => {
    expect(privateKind("Wifi password: ask staff")).toBeNull();
    expect(privateKind("Wifi password: correct horse ask staple")).toBe("password");
    expect(privateKind("Wifi password: correct horse the staple")).toBeNull();
    expect(privateKind("Wifi password: correct horse battery and staple")).toBeNull();
  });
  it("ends the words at a Thai, Japanese or Korean word that closes a sentence, and at no other word in those scripts", () => {
    expect(privateKind("รหัสไวไฟคือ purple monkey dishwasher ค่ะ")).toBe("password");
    expect(privateKind("รหัสไวไฟคือ purple monkey dishwasher ใช้ได้ทุกชั้น")).toBeNull();
    expect(privateKind("パスワードは purple monkey dishwasher です")).toBe("password");
    expect(privateKind("パスワードは purple monkey dishwasher で変えます")).toBeNull();
  });
  it("reads words only straight after a colon, an equals sign or a link that joins a value", () => {
    // Straight after the word they name a kind of password or a thing about one, and after "be" what happens to one.
    expect(privateKind("Password strength meter turns green")).toBeNull();
    expect(privateKind("The new password will be correct horse battery staple")).toBeNull();
  });
  it("refuses any plain words with no word of a sentence among them, whatever they say, as it refuses one such word", () => {
    // Two or more after a colon, three or more after a link, none in `SENTENCE_WORDS` and the first not in `LEADING_WORDS`:
    // these hold no password, and only a list of every such word could tell. Refusing them is the safe side, and the owner can
    // say the same in other words ("The guest network has its own password"). A fact already kept in one of these shapes is no
    // longer used once this rule is deployed (item 378).
    expect(privateKind("Wifi password: guest")).toBe("password");
    expect(privateKind("Wifi password: guest network")).toBe("password");
    expect(privateKind("Password hint: favourite")).toBe("password");
    expect(privateKind("Password hint: favourite colour")).toBe("password");
    expect(privateKind("Wifi password: Mali knows")).toBe("password");
    expect(privateKind("Password reset: email support")).toBe("password");
    expect(privateKind("Wifi password: table tent card")).toBe("password");
    expect(privateKind("Wifi password: open network")).toBe("password");
    expect(privateKind("Password rules: sixteen characters minimum")).toBe("password");
    expect(privateKind("The password's expiry date passed")).toBe("password");
    expect(privateKind("The guest network has its own password")).toBeNull();
  });
  it("refuses pictures in quotes, as it refuses anything in quotes", () => {
    // In quotes a value is a password whatever it holds (item 364); only pictures without quotes are no value (`PICTURES`).
    expect(privateKind('Wifi password: "🐱🐶🐭🐹"')).toBe("password");
    expect(privateKind("Password: “🔥🔥🔥🔥”")).toBe("password");
  });
  it("refuses a word with a picture written onto it, as a word with any symbol in it", () => {
    // Item 364's rule for one word: four characters or more with a symbol among them. A picture with a space before it ends the
    // words instead (`PICTURES`).
    expect(privateKind("Wifi password: correct horse battery staple😊")).toBe("password");
    expect(privateKind("Wifi password: ask the staff😊")).toBe("password");
  });
});

// What several plain words cannot tell (item 364b, `docs/decisions/364b-multiword-password.md`): a passphrase holding a word that
// starts or joins an English sentence reads as one, Thai, Chinese, Japanese and Korean write a sentence's words without spaces,
// and a run of more words than a passphrase has is read as a sentence. Each is kept, and is pinned here so a change to it is seen.
describe("privateKind keeps what several words cannot tell apart", () => {
  it.each([
    ["a passphrase holding a word of a sentence", "Wifi password: sunny day at the beach"],
    ["a passphrase holding 'and'", "Wifi password: salt and pepper"],
    ["a passphrase starting with a word that says what to do", "Wifi password: find purple monkey"],
    ["two plain words after 'is'", "The wifi password is sunny day"],
    ["a passphrase in Thai with no quotes", "รหัสผ่าน: แมวน้อยน่ารัก"],
    ["a passphrase before Thai the sentence goes on in", "รหัสไวไฟคือ purple monkey dishwasher ใช้ได้ทุกชั้น"],
    ["a passphrase before a dash and more words", "Wifi password: sunny day beach - ask staff if it fails"],
    ["a passphrase straight after the word", "Password correct horse battery staple"],
    // After a link only the first word is read as one value, and a passphrase is plain words, so a word with digits in it, or a
    // number too short to be a value, breaks one.
    ["a passphrase after 'is' that ends in a word with digits", "The wifi password is correct horse battery staple1"],
    ["a passphrase holding a short number", "Wifi password: correct horse 42 staple"],
    // A smiley made of marks is no picture: its colon starts another value, and its bracket is no plain word.
    ["a passphrase, then a smiley made of marks", "Wifi password: correct horse battery staple :)"],
    ["a passphrase after a word of a sentence straight after the link", "The wifi password is now correct horse battery staple"],
    // Only the closing words `CLOSING_WORD` lists end the words.
    ["Japanese: a passphrase, then a closing word not listed", "パスワードは correct horse battery staple だよ"],
    ["Korean: a passphrase, then a closing word not listed", "비밀번호는 correct horse battery staple 야"],
    // Pictures alone without quotes say how the words feel, so a password made only of them is kept; in quotes it is refused.
    ["pictures alone after a colon, with no quotes", "Wifi password: 🐱🐶🐭🐹"],
  ])("%s", (_name, text) => expect(privateKind(text)).toBeNull());
});

describe("how long privateKind reads several words", () => {
  // A word is matched in one pass, and a passphrase is read for at most eight words. A pattern that backtracked over a word's
  // letters would take seconds on the 32 before a digit here, and one that went back over the words already read would take
  // as long on the 100,000, far past the length every write keeps (`MAX_TEXT`, which `textRefusal` checks before anything is
  // read). Either then overruns the test's time limit, which vitest fails once the call returns.
  const LONG = 100_000;
  it.each([
    ["32 letters, then a digit", `Wifi password: correct ${"a".repeat(32)}1`, "password"],
    ["plain words past the most a passphrase has", `Wifi password: ${"correct horse ".repeat(LONG)}`, null],
    ["words joined by hyphens past the most", `Wifi password: ${"ab-".repeat(LONG)}ab`, null],
    ["a word of letters and hyphens that ends in a mark", `Wifi password: correct ${"ab-".repeat(LONG)}#`, "password"],
    ["a word of letters that ends in a digit", `Wifi password: correct ${"a".repeat(LONG)}1`, "password"],
    ["plain words, then a Thai polite word", `Wifi password: ${"aa ".repeat(LONG)}ค่ะ`, null],
    ["plain words after 'is'", `The wifi password is ${"correct ".repeat(LONG)}`, null],
  ] as const)("answers at once: %s", (_name, text, kind) => expect(privateKind(text)).toBe(kind));
});

describe("how long privateKind reads the marks that close a word", () => {
  // The quotes, brackets and marks at a word's end are read back from its end, each once (`withoutClosing`, `digitsWithin`,
  // `endsWithPhraseMark`). A pattern anchored at the end ("[.,!?]+$") is tried again from every place in the word, so 100,000
  // marks before a letter took from 3 to 55 seconds when measured, the square of their number. The limit here is one second:
  // far above the milliseconds the reading takes, and far below the seconds the square takes, which vitest fails once the call
  // returns.
  const LONG = 100_000;
  const LIMIT_MS = 1_000;
  it.each([
    ["full stops, then a letter, after a colon", `Wifi password: correct ${".".repeat(LONG)}a`, "password"],
    ["marks, then a letter, after 'is'", `The wifi password is ${"!".repeat(LONG)}a`, "password"],
    ["full stops, then a digit, after a PIN word", `PIN: ${".".repeat(LONG)}1`, null],
    ["commas and quotes, then a letter, after a colon", `Wifi password: correct ${',"'.repeat(LONG)}a`, "password"],
  ] as const)("answers at once: %s", (_name, text, kind) => expect(privateKind(text)).toBe(kind), LIMIT_MS);
});

// Each opening quote with its own closing one, and each quote that closes straight after it, after the words for a password
// and for a PIN in English, Thai, Japanese, Chinese and Korean (CodeRabbit on #1168). A failure names the language and the
// shape, never the words.
const PAIRS = [['"', '"'], ["'", "'"], ["“", "”"], ["‘", "’"], ["„", "”"], ["«", "»"], ["「", "」"], ["『", "』"]] as const;
const CLOSING = ["”", "’", "»", "」", "』"] as const;
const SAY_PASSWORD = { English: "Password: ", Thai: "รหัสผ่าน: ", Japanese: "パスワード：", Chinese: "密码：", Korean: "비밀번호: " };
const SAY_PIN = { English: "PIN: ", Thai: "รหัส PIN: ", Japanese: "暗証番号：", Chinese: "验证码：", Korean: "인증번호: " };

describe("a quote that closes, where a value starts", () => {
  // Straight after the opening quote, a quote that closes is the value's first mark, with a letter, a digit or a mark after
  // it, unless it closes its own pair (“”) and a mark follows: the pair then holds nothing, and the words after it are read
  // as words, "!Tis" refused for its mark. A PIN is found after it whatever follows, a space too.
  const rests = { "a letter": "Tis the season", "a digit": "2026 winter", "a mark": "!Tis the season" };
  const codes = { digits: "4821", "a space and digits": " 4821" };
  it.each(PAIRS.flatMap(([open, end]) => CLOSING.map((close) => [open, close, end] as const)))("%s then %s", (open, close, end) => {
    for (const [language, word] of Object.entries(SAY_PASSWORD)) {
      for (const [shape, rest] of Object.entries(rests)) {
        expect(privateKind(`${word}${open}${close}${rest}${end}`), `${language} password word, then ${shape}`).toBe("password");
      }
    }
    for (const [language, word] of Object.entries(SAY_PIN)) {
      for (const [shape, code] of Object.entries(codes)) {
        expect(privateKind(`${word}${open}${close}${code}${end}`), `${language} PIN word, then ${shape}`).toBe("password");
      }
    }
  });
  // Swedish and Finnish write the quote that closes on both sides, and a PIN's digits are read inside any quotes.
  const values = { "two words": "sunny day", "three words": "Tis the season" };
  it.each(CLOSING)("%s on both sides", (close) => {
    for (const [language, word] of Object.entries(SAY_PASSWORD)) {
      for (const [shape, value] of Object.entries(values)) {
        expect(privateKind(`${word}${close}${value}${close}`), `${language} password word, ${shape}`).toBe("password");
      }
    }
    for (const [language, word] of Object.entries(SAY_PIN)) {
      expect(privateKind(`${word}${close}4821${close}`), `${language} PIN word`).toBe("password");
    }
  });
});

describe("privateKind's limits", () => {
  it("reads a card of 13 to 19 digits, and not 12 or 20 that pass the same check", () => {
    expect(privateKind("4222222222222")).toBe("card_number");
    expect(privateKind("422222222222")).toBeNull();
    expect(privateKind("6222020000000000000")).toBe("card_number");
    expect(privateKind("62220200000000000007")).toBeNull();
  });
  it("joins groups split by at most three spaces or dashes", () => {
    expect(privateKind("4111   1111 1111 1111")).toBe("card_number");
    expect(privateKind("4111    1111 1111 1111")).toBeNull();
  });
  it("takes a PIN of 4 to 12 digits", () => {
    expect(privateKind("PIN 482")).toBeNull();
    expect(privateKind("PIN 4821")).toBe("password");
    expect(privateKind("PIN 123456789012")).toBe("password");
    // Thirteen digits that pass neither check are no PIN and no number memory refuses.
    expect(privateKind("PIN 1234567890123")).toBeNull();
  });
  it("takes a password of four characters or more unless it is in quotes", () => {
    expect(privateKind("The password is ab1")).toBeNull();
    expect(privateKind("The password is abc1")).toBe("password");
    expect(privateKind("The password is 'ab1'")).toBe("password");
  });
  it("ends a sentence at a full stop outside quotes, never at one inside them", () => {
    expect(privateKind('Password: "Hi. There"')).toBe("password");
    expect(privateKind('Password: ask the staff. "Hi. There" is a greeting')).toBeNull();
    expect(privateKind("Password:\n\"Hi. There\"")).toBe("password");
  });
  it("reads the next line only after a colon or an equals sign ending the line, and only its first sentence", () => {
    expect(privateKind("Password\nhunter2")).toBeNull();
    expect(privateKind("Password:\nhunter2")).toBe("password");
    expect(privateKind("Password:\nask the staff.\nhunter2")).toBeNull();
    expect(privateKind("Password:\nask the staff. hunter2 is a name")).toBeNull();
  });
  it("looks for the password's value within eight words of the word", () => {
    expect(privateKind("The password for the very old admin page is Shop2026")).toBe("password");
    expect(privateKind("The password for the very very old admin page is Shop2026")).toBeNull();
  });
  it("reads the word saying what a number is within 48 characters before it", () => {
    expect(privateKind(`Order${" ".repeat(43)}2512110004560`)).toBeNull();
    expect(privateKind(`Order${" ".repeat(44)}2512110004560`)).toBe("id_number");
  });
  // Each 16 digits pass the Luhn check: only where they start differs.
  it.each([
    ["Mir's first", "2200000000000004", "card_number"],
    ["Mir's last", "2204000000000000", "card_number"],
    ["the one after Mir's", "2205000000000009", null],
    ["the one before Mastercard's 2-series", "2220000000000000", null],
    ["Mastercard's 2-series first", "2221000000000009", "card_number"],
    ["Mastercard's 2-series last", "2720000000000005", "card_number"],
    ["the one after Mastercard's 2-series", "2721000000000004", null],
    ["the one before JCB's", "3527000000000008", null],
    ["JCB's first", "3528000000000007", "card_number"],
    ["JCB's last", "3589000000000003", "card_number"],
    ["the one after JCB's", "3590000000000000", null],
    ["Diners Club's 305", "3050000000000003", "card_number"],
    ["306, no network's", "3060000000000001", null],
    ["Diners Club's 3095", "3095000000000000", "card_number"],
    ["American Express's 34", "3400000000000000", "card_number"],
    ["33, no network's", "3300000000000001", null],
  ] as const)("reads a card's start: %s", (_name, text, kind) => expect(privateKind(text)).toBe(kind));
});

describe("what privateKind reads", () => {
  it("answers only a kind, the same for the same words however they are typed", () => {
    for (const text of ["4111111111111111", "４１１１１１１１１１１１１１１１", "๔๑๑๑๑๑๑๑๑๑๑๑๑๑๑๑"]) expect(privateKind(text)).toBe("card_number");
  });
  it("finds a number before a password in the same words", () => {
    expect(privateKind("password: hunter2, card 4111 1111 1111 1111")).toBe("card_number");
  });
});
