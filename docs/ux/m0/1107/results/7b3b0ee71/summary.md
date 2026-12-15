# Automated baseline, 7b3b0ee71

Checkout: 32c3ab544bd35dc4db41d0ca45bd1e0e52e984d1; app code identical to the M0 base 7b3b0ee71. Run 2026-12-15T02:38:15.942Z to 2026-12-15T02:38:50.887Z (UTC).

Client: Chromium 159.0.8154.6 (Playwright 1.65.1), the desktop app's browser build (Vite 8.4.1), Practice mode. Load average at start 95.64 76.99 59.96, at end 80.31 75.37 60.06. Times are this machine's, under that load, and include the stand-in hosts' own scripted delays.

## first-reply

| Run | Result | Steps | Elapsed ms | Wall ms | Context switches | App errors | Unsupported | Failed checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| first-reply-auto-1 | PARTIAL | 13 actions, 11 checks | 2666 | 2716 | 5 | 0 | A1 A11 A15 A16 A19 | A7 A21 |
| first-reply-auto-2 | PARTIAL | 13 actions, 11 checks | 2508 | 2582 | 5 | 0 | A1 A11 A15 A16 A19 | A7 A21 |
| first-reply-auto-3 | PARTIAL | 13 actions, 11 checks | 2501 | 2565 | 5 | 0 | A1 A11 A15 A16 A19 | A7 A21 |

| Step | Kind | What | Result (every run) | Median ms | Switch |
| --- | --- | --- | --- | --- | --- |
| A1 | check | Thai is offered at the start | UNSUPPORTED | 19 |  |
| A2 | action | Choose Practice: press Continue on this computer | PASS | 44 | page |
| A3 | action | Type the shop's name | PASS | 16 |  |
| A4 | action | Press Continue | PASS | 32 | page |
| A5 | action | Pick LINE as where customers write | PASS | 30 |  |
| A6 | action | Press Continue | PASS | 118 | page |
| A7 | check | The first chat opens with nothing over it | FAIL | 3 |  |
| A8 | action | Close the offer: press Not now | PASS | 34 | panel |
| A9 | action | Press the starter about customers on LINE | PASS | 35 |  |
| A10 | action | Send it | PASS | 689 | page |
| A11 | check | The starter leads to a customer's message and a reply to edit | UNSUPPORTED | 2 |  |
| A12 | action | Type /approve in the box (Manut's first message names it) | PASS | 7 |  |
| A13 | action | Send it | PASS | 807 |  |
| A14 | check | The reply's card names who it goes to | PASS | 3 |  |
| A15 | check | The card names the fixture's customer, คุณเมย์ on LINE | UNSUPPORTED | 1 |  |
| A16 | check | Who and how are shown apart from the message | UNSUPPORTED | 1 |  |
| A17 | action | Press Change | PASS | 34 |  |
| A18 | action | Replace the words with the pickup reply | PASS | 3 |  |
| A19 | check | The changed reply can be read again before anything is approved | UNSUPPORTED | 1 |  |
| A20 | action | Press Save and send (Practice; the rehearsal ends here) | PASS | 657 |  |
| A21 | check | The result says plainly whether anything was sent | FAIL | 2 |  |
| A22 | check | Practice is named on screen | PASS | 1 |  |
| A23 | check | Nothing left this computer during the run | PASS | 0 |  |
| A24 | check | No count beside Needs you | PASS | 1 |  |

## owner-engineer

| Run | Result | Steps | Elapsed ms | Wall ms | Context switches | App errors | Unsupported | Failed checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| owner-engineer-auto-1 | PARTIAL | 16 actions, 9 checks | 1388 | 1427 | 10 | 0 | B3 B4 B17 | none |
| owner-engineer-auto-2 | PARTIAL | 16 actions, 9 checks | 1368 | 1407 | 10 | 0 | B3 B4 B17 | none |
| owner-engineer-auto-3 | PARTIAL | 16 actions, 9 checks | 1383 | 1424 | 10 | 0 | B3 B4 B17 | none |

A step whose kind says "read from source" ran nothing in the browser: its result is what the code at 7b3b0ee71 says, and it has no time.

| Step | Kind | What | Result (every run) | Median ms | Switch |
| --- | --- | --- | --- | --- | --- |
| B1 | check | The lane is open in the Simple view | PASS | 2 |  |
| B2 | action | Type the owner's note in the lane's box, unsent | PASS | 6 |  |
| B3 | check | A preview can be opened in Simple to mark the price | UNSUPPORTED | 1 |  |
| B4 | check | The Simple and Developer switch is in the open lane | UNSUPPORTED | 1 |  |
| B5 | action | Go to Code in the sidebar | PASS | 45 | page |
| B6 | action | Choose Developer | PASS | 41 | mode |
| B7 | action | Open the same lane from the sidebar | PASS | 45 | page |
| B8 | check | Same lane, and the owner's note is still in its box | PASS | 1 |  |
| B9 | action | Open Preview | PASS | 38 | panel |
| B10 | action | Start the preview | PASS | 820 |  |
| B11 | action | Turn on Design | PASS | 64 |  |
| B12 | action | Pick the wrong price on the page | PASS | 45 |  |
| B13 | check | The pick names the price | PASS | 2 |  |
| B14 | action | Write what should change | PASS | 11 |  |
| B15 | action | Press Add to chat | PASS | 33 |  |
| B16 | check | The mark sits beside the owner's note in the same lane's box | PASS | 2 |  |
| B17 | check, read from source | The mark is tied to a file and a revision | UNSUPPORTED |  |  |
| B18 | action | Go to Code in the sidebar | PASS | 31 | page |
| B19 | action | Choose Simple | PASS | 32 | mode |
| B20 | action | Open the lane from the sidebar in Simple | PASS | 40 | page |
| B21 | check | In Simple: same lane, the owner's note and the mark | PASS | 4 |  |
| B22 | action | Go to Code in the sidebar | PASS | 40 | page |
| B23 | action | Choose Developer | PASS | 43 | mode |
| B24 | action | Open the lane from the sidebar | PASS | 50 | page |
| B25 | check | After the round trip: same lane, note, mark and preview | PASS | 11 |  |

## parallel

| Run | Result | Steps | Elapsed ms | Wall ms | Context switches | App errors | Unsupported | Failed checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| parallel-auto-1 | PARTIAL | 6 actions, 7 checks | 208 | 232 | 4 | 0 | none | C2 C5 |
| parallel-auto-2 | PARTIAL | 6 actions, 7 checks | 194 | 215 | 4 | 0 | none | C2 C5 |
| parallel-auto-3 | PARTIAL | 6 actions, 7 checks | 209 | 230 | 4 | 0 | none | C2 C5 |

| Step | Kind | What | Result (every run) | Median ms | Switch |
| --- | --- | --- | --- | --- | --- |
| C1 | action | Type the next instruction in lane 1's box, unsent | PASS | 5 |  |
| C2 | check | All ten lanes show in the sidebar without scrolling | FAIL | 1 |  |
| C3 | action | Go to Code in the sidebar | PASS | 46 | page |
| C4 | check | The stale lane stands out in the list | PASS | 1 |  |
| C5 | check | The stale row's words say the result is out of date | FAIL | 5 |  |
| C6 | action | Open the stale row's details | PASS | 34 |  |
| C7 | check | The details say why | PASS | 1 |  |
| C8 | action | Open the stale lane | PASS | 46 | page |
| C9 | action | Open Tests | PASS | 35 | panel |
| C10 | check | Tests says the result is of older code | PASS | 3 |  |
| C11 | action | Go back to lane 1 from the sidebar | PASS | 37 | page |
| C12 | check | Lane 1's unsent instruction is intact | PASS | 1 |  |
| C13 | check | Lane 1's pane shows what it showed before | PASS | 1 |  |
