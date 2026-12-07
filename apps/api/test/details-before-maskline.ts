/// The one pattern `hideDetails` used before item maskline (alpha at d71ebb0d8), kept whole so a test can hold the new reader
/// to "nothing hidden before is shown now" (docs/decisions/maskline-mask-linear.md). It reads some shapes in quadratic time,
/// so a test gives it only short strings. Do not change it to follow the source: it is the record of what was hidden.
const D = "\\p{Nd}";
const NUM = D + "(?:\\p{Nd}|[,.](?=" + D + ")|[ \\u00a0\\u202f](?=" + D + "{3}(?!\\p{Nd})))*";
const CURRENCY_SIGN = "฿|THB|USD|EUR|GBP|JPY|KRW|CNY|RMB|US\\$|\\$|€|£|¥|￥|＄|￡|￦|₩|₹|₫|₱|₽|₪";
const AMOUNT =
  "(?:" + CURRENCY_SIGN + ")\\s{0,8}[+\\-−]?" + NUM +
  "|(?<!\\p{Nd})(?<!\\p{Nd}[,.])" + NUM + "\\s{0,8}(?:บาท|สตางค์|baht|satang|dollars?|ドル|円|원|元|块|" + CURRENCY_SIGN + ")";
const PEOPLE =
  "(?<![\\p{L}._%+-])[\\p{L}\\p{N}._%+-]+@[\\p{L}\\p{N}.-]+\\.[\\p{L}]{2,}" +
  "|\\+" + D + "{1,3}[\\s-]?" + D + "{1,4}(?:[\\s-]?" + D + "{2,4}){2,3}" +
  "|(?<![\\p{L}\\p{N}])\\([0๐０]" + D + "{1,2}\\)[\\s-]?" + D + "{3}[\\s-]?" + D + "{3,4}(?![\\w\\p{Nd}])" +
  "|(?<![\\w\\p{Nd}])[0๐０]" + D + "{1,2}[\\s-]?" + D + "{3}[\\s-]?" + D + "{3,4}(?![\\w\\p{Nd}])" +
  "|(?<![\\p{L}\\p{N}])@[\\p{L}\\p{N}._-]{2,}";
const DIGITS = "(?<!\\p{Nd})" + D + "(?:-?" + D + "){7,}(?!\\p{Nd})";
const DETAILS_BEFORE = new RegExp(`${PEOPLE}|${AMOUNT}|${DIGITS}`, "giu");

/// Where the old pattern hid something, as `[start, end]` pairs.
export function detailSpansBefore(text: string): Array<[number, number]> {
  return [...text.matchAll(DETAILS_BEFORE)].map((found) => [found.index, found.index + found[0].length]);
}
