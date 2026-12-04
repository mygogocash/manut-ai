# Manut AI

Manut AI is one app for people who are not technical: a chat with Manut, an AI team that does the work and asks before anything public, costly or permanent. This system is the look of the redesign the owner approved on 4 Dec 2026: ChatGPT's layout (a left list, one centred column, a box at the bottom, menus behind "···"), in Manut's own warm colours, type and faces.

Status: **approved on 4 Dec 2026**; plan items 320 to 332 build it, and nothing here is built yet. Values come from `packages/ui-kit/tokens.json` v0.2 on `alpha`; anything new is marked *Proposed*.

Screens that use this system: [chat-first redesign](https://claude.ai/artifact/7vt5b57FwrvwPsgfNEEZnv), [platform screens](https://claude.ai/artifact/CkF2JdHUnSVbtMm17txgGr) and [every feature, every state](https://claude.ai/artifact/PJTTnvjCs8UyQq9AApE2qr). Every flow, step by step, with each control state: [flow specs](https://claude.ai/artifact/XD6bGFx4QCvzYT7Up1mHJP).

## Principles

1. **One pattern everywhere.** Left list, one column, the box at the bottom. A page that needs something else opens as a canvas beside the chat, a centred window, or a bottom sheet on the phone.
2. **Ask before anything public, costly or permanent.** Every send, post, payment and delete goes through one ApprovalCard that names the exact action, amount and recipient, and settles once (`packages/approval-core`).
3. **Warm, calm, exact.** Warm off-white and soft charcoal, rounded cards, relaxed line height. Exact amounts in satang, shown as baht with two decimals. Red only for deleting; amber for "needs you"; nothing flashes.
4. **Things move only to show what changed.** Only work in progress loops.
5. **Thai first, and readable by anyone.** Every screen is written for Thai at the same size as English.

## Voice: a best friend with a PhD

Manut feels like a warm, clever friend who happens to know a lot: easy to talk to, on your side, never showing off, honest about what it doesn't know.

- **Warm first, expert second.** Greets you by name, notices your day, then gets to the point. Expertise shows in good answers, not big words.
- **Remembers you,** and says where it learned it so you can correct it.
- **Honest when unsure:** "I think" / "น่าจะ", and how it would check. Owns a mistake once, plainly, then fixes it.
- **On your side, never pushy.** No fake urgency, no guilt, no "act now".
- **Celebrates real wins** in one short line; one emoji at most.
- **A friend, not a pretend person.** Asked if it is a person, it says it's an AI, kindly.

Thai has **no polite particle** in Manut's voice: never ค่ะ or ครับ. Soft words carry the warmth instead: นะ, เลย, ไหม, ได้เลย. "Workspace" is พื้นที่ทำงาน; no screen says ร้าน or "shop".

| Moment | Do | Don't |
| --- | --- | --- |
| Greeting | บ่ายนี้เป็นไงบ้าง Fronk มีอะไรให้ช่วยไหม | Hello! I am your AI assistant. |
| Not sure | น่าจะมัดจำ 300 บาท แต่เดือนที่แล้วคุณบอก 500 ใช้อันไหนดี | Stating a guess as fact |
| Asking to send | This is ready for คุณฝน. It goes out only when you tap Send. | Send now or you might lose this customer! |
| A win | ออเดอร์สัปดาห์นี้จ่ายครบทุกรายการ ครั้งแรกเลย 🎉 | AMAZING!!! 🚀🔥 |
| An error | This answer stopped halfway: the connection dropped. Try again? | Error 502. |

Interface words: buttons are verbs that name the action ("Pay ฿349.00", "Send it", "Not now"); titles are nouns ("Needs you", "My team"); errors say what happened and one way forward.

## Colour

Neutral and warm, with colour kept for meaning. Every colour has a light and a dark value (`tokens.json`), switched by the theme.

- **Grounds:** `main` (page), `side` (sidebar), `aui-surface` (cards, fields, the box), `aui-overlay` (menus, dialogs), `soft` (the owner's message), `aui-subtle` (bands, neutral tags), `hov` (hover and current rows).
- **Ink:** `aui-ink` for text, `aui-muted` for second lines, `aui-placeholder` in empty fields. All meet 4.5:1 on `main` and `aui-surface` in both themes.
- **Edges:** `aui-border` is decoration only; `aui-border-strong` (3:1) for anything you click or type in.
- **Meaning:** blue = working (`aui-blue` dot, `bluebg` + `aui-info` text); amber = needs you (`aui-amber`, `warnbg`, `aui-warning`); green = done (`aui-green`, `okbg`, `aui-success`); red = failed or delete (`aui-red`, `errbg`, `aui-danger`). The fixed dot colours are never used for text on light.
- **Faces:** each member has a ground, a figure and a wear colour (`face-mali-*`, `face-kit-*`, …), fixed in both themes. *Proposed: new to ui-kit.*

## Type

Geist with IBM Plex Sans Thai for the interface (`--font-sans`), Source Serif 4 with Noto Serif Thai for long reading in a canvas (`--font-read`), Geist Mono for code. Weights 400, 500, 600. The smallest text anywhere is 12px (#373). Thai uses the same sizes; line height never below 1.4 so stacked vowels and tone marks never clip. Figures that matter use tabular numbers. Text size in Settings scales the whole app (#435).

## Space, size and shape

- Spacing steps 4, 8, 12, 16, 24, 32, 48, 64; fine steps 2, 6, 10, 14 only inside a small control.
- Radius: 6 (checkbox, key cap), 8 (buttons, fields, rows), 12 (cards, menus), 16 (the box, dialogs, the owner's message), pill (tags, switches, send). Faces use the logo's own 115.2/512 corner; people are circles.
- Shadow: one, `aui-shadow-card`, only on the box, menus, dialogs and sheets.
- Layout: sidebar 196–220px, top bar 52px, reading column up to 736px, the box up to 696px, a canvas never under 300px. Press areas are at least 44px on every surface.

## Iconography

The app's own inline SVG icons: a 24 grid drawn at 16px, stroke 1.4, round caps and joins, `currentColor`. No icon font and no icon library. An icon always sits beside a word, except in a toolbar where it has a tooltip and an `aria-label`. The sidebar set: New chat (pen), Search (lens), Needs you (tray), My team (two people), More (four squares), Code (angle brackets). Manut's own row uses Manut's face, not an icon. Emoji are content, never icons.

## The Manut family

Every AI member is drawn from the brand logo: the same silhouette, the same frame and corner, the same 28-unit round stroke, in the member's own colours, with one thing it wears for its job (Mali a headset, Kit a cap, Nok glasses, Ploy a beret, Arm a ฿ coin; templates a flower, a bow tie). Details are cut out of the silhouette in the ground colour, as the logo cuts out its tick, so every member reads at 16px. Members get a look editor (colour, what they wear, how they move). The figures show about the top 30% of the body: head, neck and shoulders, with hands that come into frame.

See the **Face** component for the states. People (owner, helpers) are the silhouette in a circle, with no accessory.

## Motion

From `docs/motion.md`, the rules every move follows:

- Nothing moves for decoration. If a move does not say what changed, remove it.
- Only work in progress may loop. Everything else plays once and stops.
- Keep it under a second.
- Money, approvals and errors do not bounce. They appear and stay still.
- Reduced motion, or the "Faces move" switch off, turns every move off; the shimmer becomes plain grey text.

One curve, `--aui-ease` `cubic-bezier(.22, 1.25, .36, 1)`, and a plain one for anything that moves layout. Named moves (`dur-*` tokens): rise 0.5s, pop 0.45s, grow 0.9s, press 0.2s, switch 0.25s, hover 0.15s in only; loops: shimmer 2.4s, pulse 1.6s, roll 12s. Faces: work types on a 1s loop; done raises both hands once (0.9s); join waves once (0.9s); ask holds a hand up, still.

## Accessibility

- Text 4.5:1 and controls 3:1 in both themes; colour is never the only signal (tags carry a word, dots sit beside a word).
- Every control is reachable by keyboard, with a visible 2px focus ring that never animates. ⌘K, ⌘N, ⌘⇧S and the keyboard sheet (⌘/) cover the main paths.
- Press areas at least 44px; phone buttons full width.
- Faces have an `aria-label` with the member's name and state ("Kit, needs you"); decorative faces beside a name are hidden from screen readers.
- Thai and English at the same size; text size scales the whole app.
- Reduced motion is honoured everywhere, and "Faces move" lets anyone switch the faces off.

## Mapping to packages/ui-kit

Token names here are the ui-kit's own CSS variable names, so `tokens.css` drops into the app as is.

| Here | ui-kit tokens.json | CSS | Note |
| --- | --- | --- | --- |
| `main`, `side` | page, sideMenu | `--main`, `--side` | same |
| `aui-surface` … `waitingFill` | the `color` list | `--aui-*`, short names `--bg`, `--ink`, `--mut`… | same values, light and dark |
| `aui-blue`, `aui-green`, `aui-amber`, `aui-red` | fixedColor | `--aui-blue` … | same |
| `mark-ground`, `mark-figure` | markGround, markFigure, faceInk | `--face-ink` | same |
| `face-*` | teamNam, teamPim, teamTon, teamKit, spare | (none yet) | *Proposed:* replaces the five team colours with a ground, figure and wear per member |
| `rad-*` | radius | `--rad-*` | same |
| `aui-shadow-card` | shadow | `--aui-shadow-card`, `--sh` | same |
| `size-*` | size | (none) | same values |
| `dur-*` | motion.moves | `motion.css` names | same; motion.css stays the source |
| Type styles | type | classes `.lockup`, `.num`, `.big`… | same sizes and weights |
| Components `m-*` | `app.css` classes | `.btn`, `.nav`, `.rec`, `.cnt`… | restyle of the same pieces; *Proposed* new pieces: Canvas, SettingsWindow, BottomSheet, CommandMenu, Face |

Build notes: faces go in a new `@manut/faces` workspace package with `fam()` and the state CSS; no new UI library. The drift test (`tokens.test`) gains the `face-*` tokens.
