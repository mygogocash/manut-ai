---
name: ui-review
description: How to check a Manut AI screen before handing it over, and how to review someone else's. Use for any change a person can see in apps/desktop, apps/web, apps/phone, packages/ui-kit or packages/mobile-ui. It checks work against the look that is already approved. It never picks a new look, palette or font.
---

# Reviewing a screen

The look is decided: `packages/ui-kit`, `docs/motion.md`, `docs/design-audit.md` and the Manut AI design system. This
skill finds what is broken, unclear or careless in a screen. It does not have a taste of its own.

What wins, in this order: safety and approvals, what the feature does today, the design system, this file.

## Not a fault here

These are chosen. Do not flag them and do not "fix" them, even if another design skill calls them generic:

- Round corners, round chips and tags, one font for everything, the small spring in `--aui-ease`.
- The characters, and their faces beside names.
- One middle dot between a state and its time: "Sent · 14:02".
- A quiet screen. If nothing is wrong, say so. A clean review is a real result; do not fill it up.

## 1. Before you build

- [ ] Open the nearest screen that already does something similar. Reuse its parts and its order.
- [ ] Write one sentence: who opens this, and the one thing they came to decide or do.
- [ ] Fix in this order: what it says, then what is on it and in which order, then how it looks. Never repaint a screen
      whose words are unclear.

## 2. Take away before you add

- [ ] Hide each subtitle, wrapper and repeated count in turn. If nothing is lost, delete it. Keep it if it carries a
      difference, a needed instruction, a name for a screen reader or a way back.
- [ ] No small label above a heading. No capitals, no letter-spacing. Codes a person types are the one exception.
- [ ] No box in a box, but for one: words that are someone else's (a message to approve, a file's text), on the quiet fill.
- [ ] No bar down one side of a rounded box. Use the quiet fill, a full edge, or an icon with a word.
- [ ] No row of equal number tiles because three or four fit. Each number answers a question and says compared with what.
      If only one does, show one, large.
- [ ] Two facts at most joined by a middle dot. A third goes on its own line or in a column.

## 3. Nothing jumps

- [ ] A row, card or button keeps its size when its state changes. The word is swapped in place.
- [ ] A skeleton has the size of what replaces it. An error or a hint has its space kept, or opens below the button, so
      the button a person is about to press does not move.
- [ ] A number that changes uses the figures of one width.
- [ ] One thing moves at a time in a card or a message. Two loops side by side is one too many.

## 4. Worst real data

Put this in the test fixture and look at it, at 390 and at 1280 wide, normal and largest text. Every value is made up and
is something a real person could have.

| Kind | Use |
| --- | --- |
| Long Thai name, no spaces | คุณพิมพ์ชนกนันท์ศิริวัฒนานุกูลกิจเจริญ |
| Shortest name | อ้อ |
| Marks above and below | ปี่ ที่ นี้ กู้ ญู น้ำผึ้ง |
| Business name | บ้านขนมฝ้าย เบเกอรี่โฮมเมด สาขาหน้าวิทยาลัยเทคนิค |
| LINE display name | one made only of emoji |
| E-mail | pimchanoknan.siriwattananukulkit@example.com |
| Money | ฿0.00, ฿1.00, −฿349.00, ฿12,345,678.90 |
| Counts | 0, 1, 1,284 |
| Missing | no picture, no surname, no last message, no date |
| Languages | the longest of the app's languages for each button |

- [ ] The name is cut, never the number, and the whole name can be reached.
- [ ] Zero, one and very many each look intended. A list of 1,000 still scrolls.

## 5. Forms and keys

- [ ] Enter while an input method is composing never sends, saves or adds. A handler that calls its own action on Enter
      checks `composing(e)` from `apps/desktop/src/lib/ime.ts` before the call. `holdImeEnter`, in the same file, only
      stops a form's own submit, not the handler's call. The app speaks Japanese, Korean and Chinese.
- [ ] Pasting works in every field, keys and codes included. Spaces at the ends are trimmed, but never in a password: it
      is kept exactly as typed or pasted. Spaces and hyphens in a phone number or a code are accepted.
- [ ] An error goes away as soon as the value is right. A failed save keeps everything the person typed.
- [ ] After a failed save the focus goes to the first field with a problem.
- [ ] On a phone, words typed into a field are 16px or more, or iPhones zoom the page.
- [ ] The control with the keyboard focus is never hidden behind a bar that stays on screen.
- [ ] A swipe up or down that starts on something draggable still scrolls the page. Lifting outside, a second finger or
      switching windows ends a drag cleanly.

## 6. Words

- [ ] A button and what follows use the same word: Send it, Sending, Sent.
- [ ] What the screen says is happening is what is happening. No "Searching the web" unless it searches.
- [ ] An answered ask stays on screen as one line: what was decided, by whom, when.
- [ ] On a page outside the app: could another product put this sentence on its own page? Then it says nothing. Write what
      Manut does. No number without a source.

## 7. The review

The person who built it does not review it. The reviewer gets the pictures, the task in one sentence and this file, not
the builder's reasons.

- Compare before and after from the same start: same data, order, filter, width and theme.
- Do the main action, then do it wrong once, with the keyboard only.
- Report the few that matter, worst first. For each: where, what a person would experience, the smallest fix.
- End with one word and its evidence. **PASS**: the task works and every line that applies was seen. **REVISE**: name the
  smallest change or check that is missing. **ASK**: a choice only the owner can make.
- List what you did not check. A line nobody looked at is not a pass.

## Where this comes from

Written for Manut AI. Ideas were read in impeccable (Apache-2.0), No Slop UI, UI UX Pro Max, affectUI and Emil Kowalski's
skills (MIT), Anthropic's frontend-design (Apache-2.0) and design-anti-slop. No text or code of theirs is in it, and
none of them needs to be installed.
