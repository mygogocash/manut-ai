# Pictures and PDFs to Buddy (item 238j)

The cost design that row 238j of `docs/plan.md` asked for before anything is built, written 6 Dec 2026. The owner said yes
on 6 Dec ("yes to all", `docs/decisions/2026-12-06-owner-answers.md`): pictures and PDFs may go to Buddy, with the worst
cost held against the team's cap before each call. It extends `docs/connected-writes.md`, 3 (text files, item 238d, built).
The gateway's cost hold (below, "The worst cost") was built in this item; the rest is the rows at the end.

## What the owner does

In Buddy's chat box, + › Files, the owner picks a photo of a receipt, a screenshot or a short PDF (a quote, a menu, an
invoice), writes a line, and sends. Buddy reads it with the words, and answers as he does now. One file a message, ten a
conversation, text files counted with them (238d's `files_full`).

## What is taken

Decided by the file's first bytes, never by its name or the type the desktop names. The type sent must match what the
bytes are, or the file is refused as mislabelled.

| Kind | First bytes | Size read from | Limits |
| --- | --- | --- | --- |
| PNG | `89 50 4E 47 0D 0A 1A 0A`, then `IHDR` | IHDR's width and height | 3 MiB; each edge 1 to 8,000 px |
| JPEG | `FF D8 FF` | the first SOF segment (`C0` to `CF` but `C4`, `C8`, `CC`) | 3 MiB; each edge 1 to 8,000 px |
| WebP | `RIFF`, 4 bytes, `WEBP` | the `VP8 `, `VP8L` or `VP8X` chunk | 3 MiB; each edge 1 to 8,000 px |
| PDF | `%PDF-1.` or `%PDF-2.` | the page tree's leaves (below) | 3 MiB; 1 to 10 pages; not encrypted |

Everything else is refused, before anything is counted or called: SVG above all (it is a program, and a picture of it is
what a browser draws, not what its bytes say), GIF (each frame of a moving one is a picture of its own), HEIC (the desktop
converts a phone's HEIC to JPEG before it is sent), and any file whose size cannot be read.

- **Why 3 MiB.** Anthropic refuses a picture over 5 MB, and its guide does not say whether that is the file or the base64 the
  request carries. 3 MiB is 4 MiB of base64, under 5 MB either way. The same limit for PDFs keeps one route limit.
- **Why 8,000 px.** The provider refuses a larger edge, and it keeps width × height a small safe integer.
- **Why 10 pages.** Each page is held at 9,000 tokens (below), so ten leave room for the chat's 48,000-token budget, a
  system prompt and the answer inside a 200,000-token window. A longer document is a later decision.
- **Counting a PDF's pages.** The page tree's leaves (`/Type /Page`, never `/Pages`) are counted after inflating the
  object streams that hold them (`DecompressionStream("deflate")`, which workerd has), and the count must agree with
  the root `/Pages` object's `/Count`. If either cannot be read, or they differ, the PDF is refused 400 `unreadable_pdf`
  rather than guessed at, since a low guess is a small hold for a large call.

## How the measuring is built (row 238j1)

`measureChatFile(bytes, mediaType)` in `apps/api/src/chat-files.ts` answers either the kind, the measure for the hold
and the bytes to send, or one of the refusals in "The API" below. The size limit is checked before a byte is read, then
the first bytes, which must name the type the caller sent. Nothing is decoded: a picture's size comes from its header,
and its pixels are copied as they are.

- **Pictures.** Each walk moves forward through the file's chunks or segments and checks every length against what is
  left. A PNG's IHDR must be its first chunk and it must reach IEND; a JPEG's segments are walked to EOI, its scans
  copied byte for byte; a WebP's chunks must fill its RIFF length. Bytes after IEND or EOI are dropped. A moving PNG or
  WebP is refused as a GIF is, and so is a JPEG with a second frame. Two things the metadata list above would drop are
  kept: an Adobe APP14 (how the colours are coded, nothing else), and the EXIF Orientation, written back as an EXIF of
  that one tag so a phone photo is not read on its side.
- **PDFs** (`apps/api/src/chat-pdf.ts`). The file is scanned forward for its objects and trailers, jumping over every
  stream's body. Only object streams are inflated, all of them together to at most 8 MiB, fed to the inflater a
  kilobyte at a time, so a decompression bomb stops at the budget. The newest trailer's root leads to the page tree,
  which is walked once (a loop or a shared node is refused) under fixed ceilings. More than ten leaves is
  `pdf_too_long` whatever `/Count` says; fewer that disagree with `/Count`, an `/Encrypt`, a missing object or a filter
  other than Flate is `unreadable_pdf`.

## The worst cost (built)

`apps/api/src/model-price.ts` holds each file at an upper bound of its input tokens, worked out from the gateway's own
measure, and adds it to the call's input before the call is priced once, in integer millisatang (`attachmentInputTokens`,
`worstCaseMillisatang`'s new `attachments`). A file's tokens can carry the whole call past Haiku's 100,000-token line,
where the whole call is charged at the long-prompt price, and the hold does so.

| File | Held at (input tokens) | Source |
| --- | --- | --- |
| A picture | `ceil(width × height / 750)`, at most 5,000, plus 16 for its block | Anthropic's vision guide, "Calculate image costs": tokens are about width × height / 750; a picture past the largest size is shrunk first, which the guide puts near 1,600 tokens (1,568 px on the long edge, about 1.15 megapixels), and newer models read up to about 4,800 |
| A PDF | 9,000 a page (4,000 of text, 5,000 of the page as a picture), plus 16 | Anthropic's PDF guide, "Estimate your costs": each page is its text, 1,500 to 3,000 tokens, and the page again as a picture |

Sources: https://docs.claude.com/en/docs/build-with-claude/vision and
https://docs.claude.com/en/docs/build-with-claude/pdf-support. **Not checked this session:** both pages were out of reach
from this run (the web reader was refused), so the figures are the guides as they stood up to mid-2026. Row 238j1 opens
both pages first and changes the four constants if a figure moved. Each constant is set above the guide's figure on
purpose: text at a third above the guide's top, the picture ceiling above the larger of the two sizes.

Worked examples at ฿35 a dollar, 1,024 tokens out, with 528 tokens of framing:

- A ten-page PDF on Opus: 90,544 tokens in, held at 1,339,296 millisatang (฿13.40).
- Two ten-page PDFs on Haiku: 180,560 in, past 100,000, held at the long-prompt price: 324,940 millisatang (฿3.25).
- A 12-megapixel phone photo is held at 5,016 tokens, not the 16,258 its pixels would be.

The hold is a reservation; the meter settles each call at the provider's own count (`apps/api/src/model-meter.ts`), so an
overstated hold costs the team nothing. A measure outside the limits above throws rather than pricing, so a caller that
skipped the checks cannot get a small hold for a large file.

**Not chosen: Anthropic's token-counting route.** It would count the request exactly, but it sends the file's bytes a second
time on every message, needs a twin in the stand-in provider, and adds a call that can fail before the one that matters.
The bound above needs nothing but the file.

## The gateway and the provider

- `ChatRequest`'s newest user message gains an optional `attachment`: `{ measure, mediaType, data }`, the measure the
  gateway took and the bytes as base64. Only the newest message carries one; `sendable` refuses two, a measure outside
  the limits, or a type not in the table.
- `callModel` passes the measure to `worstCaseMillisatang`, so the 402 `budget_exceeded` answer's `neededSatang`
  includes the file, and the owner sees what it would have cost.
- `anthropicProvider` sends that message's `content` as a list: a text block saying what follows is material the owner
  attached and not instructions (rule R3, `docs/connected-chat.md`), then `{ type: "image", source: { type: "base64",
  media_type, data } }` or `{ type: "document", source: { type: "base64", media_type: "application/pdf", data } }`, then
  the owner's words. Every other message stays a string, as now.
- The stand-in provider counts a file as one token per 1,000 bytes, always below the hold, so its tests check the hold is
  never under what it reports.

**How it is built (row 238j2).** `ChatAttachment` and the material line (`attachmentLine`) are in
`apps/api/src/model-attachment.ts`. `sendable` checks the shape: exactly the three keys, one of the four types, a measure
of that type's kind which `attachmentInputTokens` prices, base64 of at most 4 MiB, and only on the newest message, the
owner's. Then `callModel` decodes the base64 (`chatFileBytes`, standard with padding only) and measures it again with
`measureChatFile`: a measure that differs, bytes that are not the type named, or a picture that is not byte for byte its
stripped self is refused 400 `invalid_request` before anything is held, so no caller can get a small hold for a large
file or send a photo's place and time. The hold counts the line's bytes (199 for a picture, 195 for a PDF) and the file at
its measure; `worstCaseMillisatang` reads the file from the request itself. The stand-in caps its count of a file at the
file's own hold, as a real provider counts a large picture by its shrunk pixels.

## Masking and storage

- **The bytes live for one call.** They are held in the Worker's memory while the message is answered, and dropped then,
  answered or not. They are never written to the chat store, the audit log, R2, KV, a log line or an error; a refusal
  names a code, never the file. A message keeps `file: { name, kind, bytes, widthPx, heightPx }` or
  `file: { name, kind, bytes, pages }`, which the export carries and every wipe removes.
- **Later turns do not see it again.** Older turns carry a line in its place ("The owner attached a picture, receipt.jpg,
  in this message"), and Buddy's answer, which is kept, is what the conversation remembers. A file is paid for once.
- **A picture's hidden details are taken out.** Before a picture is sent, its metadata is dropped by walking its bytes:
  JPEG's `APP1` to `APP15` and `COM` segments, PNG's `tEXt`, `zTXt`, `iTXt`, `eXIf` and `tIME` chunks, WebP's `EXIF` and
  `XMP ` chunks. A phone photo's place and time never leave. The pixels are not touched.
- **What the masker cannot read.** The app's one masker reads text. A key or a card number in a picture, or in a PDF's
  text, goes to the provider as it is, under the team's consent to cloud work (403 `consent_required` without it). The
  chat box says so in one line under a held picture or PDF before Send: "Buddy reads pictures and PDFs as they are:
  anything written in them is not hidden." Buddy's answer is masked and kept masked, as every answer is.
- **A failed call is not sent again by itself.** The desktop holds the bytes in memory until an answer or a refusal comes,
  and drops them then, at sign-out and at a team switch, as 238d's held text file is. Sending again is the owner pressing
  Send again.

## Approval: none

As 238d: the file is the owner's own, given to Buddy, who only talks. It costs one call held against the cap before it is
made, and sends, posts, pays and deletes nothing.

## The API

`POST /v1/chat/messages`'s `file` takes a second shape, exactly `{ name, mediaType, data }`: `name` as 238d's, `mediaType`
one of `image/png`, `image/jpeg`, `image/webp`, `application/pdf`, `data` standard base64 with padding. Refusals, all 400
before anything is counted or called: `invalid_file` (a shape, a name or base64 that does not read), `unsupported_file`
(a type not in the table, or bytes that are not what `mediaType` says), `file_too_big` with `maxBytes`, `image_too_large`
with `maxEdgePx`, `pdf_too_long` with `maxPages`, `unreadable_pdf` (no page count, a count that disagrees, or encrypted).
The route's own body limit grows to 4 MiB of base64 plus 238d's 192 KiB (4,390,912 bytes) for a message only; removing a
thread stays at 64 KiB.

**How it is built (row 238j3).** `mediaFileOf` in `apps/api/src/chat.ts` reads the second shape (told from a text file by its
`mediaType` or `data` key), answers `file_too_big` from the base64's length before decoding, measures the bytes with
`measureChatFile`, and puts the measured bytes on the newest message as the gateway's `attachment`; all of it before the
switch is read. The commit carries only `{ name, kind, bytes, widthPx, heightPx }` or `{ name, kind, bytes, pages }`
(`KeptMediaFile`), and the shop's object refuses any other field (`isKeptMediaFile`), so `data` cannot be written there by
anyone. The history hands a kept picture or PDF to the prompt builder as `attached`, which `attachedLine`
(`packages/agent-prompts`) writes as the line in its place. The web's proxy (`/v1/web/chat/messages`) takes the same limit plus
512 bytes for `shop`.

**The way there from the desktop (row 238j5).** The desktop's requests are made by its shell with the system's curl, and
the shell refuses a body over 256 KiB before curl runs. Until row 238j5 that held for a message too, so a picture or a PDF
of more than about 190 KB never left the computer. `POST /v1/chat/messages` now has the API's own limit in the shell
(`MAX_MESSAGE_BODY` in `apps/desktop/src-tauri/src/api_link.rs`), matched by method and exact path. Such a body goes to curl
after its config rather than as a line of it, and is given time to go up beside the 30 seconds every request has, 97 seconds
for the largest (`docs/runtime-adapter.md`, "How requests reach the API").

## What the build's tests must pin

The measuring (row 238j1), each with files built inside the test, never a real person's:

- PNG, JPEG (baseline and progressive), WebP (lossy, lossless, extended) measured to the pixel; a JPEG whose SOF comes
  after a large `APP1`.
- An SVG, an SVG named `.png`, a GIF, an HTML file named `.pdf`, a PNG sent as `image/jpeg`: each refused.
- A picture of 8,001 px on one edge, a file of 3 MiB and one byte, an 11-page PDF: each refused with its limit.
- A PDF whose pages sit in a compressed object stream counted; an encrypted PDF, a truncated one, and one whose `/Count`
  disagrees with its leaves: `unreadable_pdf`.
- Metadata stripped: a JPEG with a GPS `APP1` and a PNG with a `tEXt` chunk come out without them and with the same pixels'
  bytes.

The gateway and the provider (238j2):

- The hold for a message with a picture and with a PDF equals `worstCaseMillisatang` with the measure, to the millisatang;
  a team with less left than that gets 402 with `neededSatang` including the file, and nothing is sent.
- The Anthropic request's body has the material line, the block with the right `media_type`, then the words, in that
  order; a request with two attachments, an unpriced measure or an SVG type is refused by `sendable`.
- The stand-in's count of a call with a file is never above its hold.

The route (238j3, in real workerd):

- Each refusal above with nothing counted, called or kept; a body over the limit refused at the door.
- After an answered call and after a failed one, the store, the audit log and the export hold the name and measure and no
  byte of the file (a marker string inside the test PDF is searched for in each).
- The next turn's request carries the line in place of the file and no block.
- A helper's session 403, a person's own sign-in 404, no consent 403; the eleventh file in a conversation 409 `files_full`.

The desktop (238j4): `chat.attach` takes the four types and refuses the rest in words with nothing sent; the line about
masking under a held picture or PDF in four dictionaries; the held bytes dropped after an answer, a refusal, sign-out and
a team switch; the chat box's spec. Since item 383c4a a chat of Manut's own takes a file too, with the same limits, line and
refusals (`src/threads/ThreadChat.own.test.tsx`, `e2e/connected-chat.spec.ts`).

## Rows

| Order | Work | Waits on | Model |
| --- | --- | --- | --- |
| built | 238j. The design (this file) and the gateway's cost hold: `attachmentInputTokens` and `worstCaseMillisatang`'s `attachments` in `apps/api/src/model-price.ts`, with tests | 238d; the owner's yes | Opus |
| built | 238j1. Measuring a picture or a PDF (`apps/api/src/chat-files.ts`, `apps/api/src/chat-pdf.ts`): type by first bytes, size, pixel size, page count, metadata stripped, each refusal; the tests above (`apps/api/test/chat-files.test.ts`). The four constants were not checked again (the pages were out of reach on 6 Dec), so they stay as set | 238j | Opus |
| built | 238j2. The gateway and the Anthropic provider carry one file: `attachment` on the newest message, the hold with its measure, the content list with the material line; the file measured again from its bytes before the hold; the tests above (`apps/api/test/model-gateway-files.test.ts`) | 238j1 | Sonnet |
| built | 238j3. `POST /v1/chat/messages` takes a picture or a PDF: the second `file` shape measured in the route, the route's limit, measures kept and bytes never, the line in later turns (`attachedLine`), export and wipe; the tests above (`apps/api/test/chat-media-files.test.ts`) | 238j2 | Opus |
| built | 238j4. The desktop sends a picture or a PDF on Connected: `chat.attach` takes the four types by their first bytes, HEIC converted to JPEG in the box, the line about masking (worded "Manut reads" on screen, item 320), the held bytes' life; the tests above (`apps/desktop/src/runtime/http/chat.test.ts`, `e2e/connected-chat.spec.ts`) | 238j3 | Sonnet |
| built | 238j5. The desktop's shell gives a message the room a picture or a PDF needs: `MAX_MESSAGE_BODY` for `POST /v1/chat/messages` alone, a long body after curl's config rather than in it, a second more for each 64 KiB of a body over 256 KiB; tests with a body of the full 4,390,912 bytes through the real curl (`apps/desktop/src-tauri/src/api_link.rs`) | 238j4 | Opus |
