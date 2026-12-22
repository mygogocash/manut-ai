# Automated baseline, 7ee9e8470

Checkout: 7ee9e8470bce4a9dff8aa76347783895cf22db6d; app code differs from the M0 base 7b3b0ee71. Run 2026-12-22T22:26:33.273Z to 2026-12-22T22:28:40.671Z (UTC).

Client: Chromium 159.0.8154.6 (Playwright 1.65.2), the desktop app's browser build (Vite 8.4.1), Practice mode. Load average at start 2.43 2.71 3.76, at end 4.81 3.39 3.88. Times are this machine's, under that load, and include the stand-in hosts' own scripted delays.

## first-reply

| Run | Result | Steps | Elapsed ms | Wall ms | Context switches | App errors | Unsupported | Failed checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| first-reply-auto-1 | PARTIAL | 13 actions, 11 checks | 2538 | 4592 | 4 | 0 | A1 A11 A15 A16 A19 | none |
| first-reply-auto-2 | PARTIAL | 13 actions, 11 checks | 2506 | 4586 | 4 | 0 | A1 A11 A15 A16 A19 | none |
| first-reply-auto-3 | PARTIAL | 13 actions, 11 checks | 2490 | 4549 | 4 | 0 | A1 A11 A15 A16 A19 | none |

| Step | Kind | What | Result (every run) | Median ms | Switch |
| --- | --- | --- | --- | --- | --- |
| A1 | check | Thai is offered at the start | UNSUPPORTED | 14 |  |
| A2 | action | Choose Practice: press Continue on this computer | PASS | 45 | page |
| A3 | action | Type the shop's name | PASS | 13 |  |
| A4 | action | Press Continue | PASS | 33 | page |
| A5 | action | Pick LINE as where customers write | PASS | 30 |  |
| A6 | action | Press Continue | PASS | 120 | page |
| A7 | check | The first chat opens with nothing over it | PASS | 2003 |  |
| A8 | action | Close the offer: press Not now | PASS | 0 |  |
| A9 | action | Press the starter about customers on LINE | PASS | 46 |  |
| A10 | action | Send it | PASS | 689 | page |
| A11 | check | The starter leads to a customer's message and a reply to edit | UNSUPPORTED | 2 |  |
| A12 | action | Type /approve in the box (Manut's first message names it) | PASS | 7 |  |
| A13 | action | Send it | PASS | 806 |  |
| A14 | check | The reply's card names who it goes to | PASS | 2 |  |
| A15 | check | The card names the fixture's customer, คุณเมย์ on LINE | UNSUPPORTED | 1 |  |
| A16 | check | Who and how are shown apart from the message | UNSUPPORTED | 1 |  |
| A17 | action | Press Change | PASS | 39 |  |
| A18 | action | Replace the words with the pickup reply | PASS | 5 |  |
| A19 | check | The changed reply can be read again before anything is approved | UNSUPPORTED | 1 |  |
| A20 | action | Press Save and send (Practice; the rehearsal ends here) | PASS | 667 |  |
| A21 | check | The result says plainly whether anything was sent | PASS | 2 |  |
| A22 | check | Practice is named on screen | PASS | 1 |  |
| A23 | check | Nothing left this computer during the run | PASS | 0 |  |
| A24 | check | No count beside Needs you | PASS | 0 |  |

## owner-engineer

| Run | Result | Steps | Elapsed ms | Wall ms | Context switches | App errors | Unsupported | Failed checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| owner-engineer-auto-1 | PARTIAL | 16 actions, 9 checks | 1412 | 1442 | 10 | 0 | B3 B17 | none |
| owner-engineer-auto-2 | PARTIAL | 16 actions, 9 checks | 1447 | 1523 | 10 | 0 | B3 B17 | none |
| owner-engineer-auto-3 | PARTIAL | 16 actions, 9 checks | 1413 | 1442 | 10 | 0 | B3 B17 | none |

A step whose kind says "read from source" ran nothing in the browser: its result is what the code at 7ee9e8470 says, and it has no time.

| Step | Kind | What | Result (every run) | Median ms | Switch |
| --- | --- | --- | --- | --- | --- |
| B1 | check | The lane is open in the Simple view | PASS | 2 |  |
| B2 | action | Type the owner's note in the lane's box, unsent | PASS | 6 |  |
| B3 | check | A preview can be opened in Simple to mark the price | UNSUPPORTED | 1 |  |
| B4 | check | The Simple and Developer switch is in the open lane | PASS | 0 |  |
| B5 | action | Go to Code in the sidebar | PASS | 47 | page |
| B6 | action | Choose Developer | PASS | 43 | mode |
| B7 | action | Open the same lane from the sidebar | PASS | 47 | page |
| B8 | check | Same lane, and the owner's note is still in its box | PASS | 1 |  |
| B9 | action | Open Preview | PASS | 42 | panel |
| B10 | action | Start the preview | PASS | 855 |  |
| B11 | action | Turn on Design | PASS | 55 |  |
| B12 | action | Pick the wrong price on the page | PASS | 49 |  |
| B13 | check | The pick names the price | PASS | 1 |  |
| B14 | action | Write what should change | PASS | 6 |  |
| B15 | action | Press Add to chat | PASS | 37 |  |
| B16 | check | The mark sits beside the owner's note in the same lane's box | PASS | 2 |  |
| B17 | check, read from source | The mark is tied to a file and a revision | UNSUPPORTED |  |  |
| B18 | action | Go to Code in the sidebar | PASS | 30 | page |
| B19 | action | Choose Simple | PASS | 30 | mode |
| B20 | action | Open the lane from the sidebar in Simple | PASS | 45 | page |
| B21 | check | In Simple: same lane, the owner's note and the mark | PASS | 2 |  |
| B22 | action | Go to Code in the sidebar | PASS | 40 | page |
| B23 | action | Choose Developer | PASS | 27 | mode |
| B24 | action | Open the lane from the sidebar | PASS | 53 | page |
| B25 | check | After the round trip: same lane, note, mark and preview | PASS | 10 |  |

## parallel

| Run | Result | Steps | Elapsed ms | Wall ms | Context switches | App errors | Unsupported | Failed checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| parallel-auto-1 | FAIL | 0 actions, 1 checks | 0 | 0 | 0 | 0 | none | none |
| parallel-auto-2 | FAIL | 0 actions, 1 checks | 0 | 0 | 0 | 0 | none | none |
| parallel-auto-3 | FAIL | 0 actions, 1 checks | 0 | 0 | 0 | 0 | none | none |

| Step | Kind | What | Result (every run) | Median ms | Switch |
| --- | --- | --- | --- | --- | --- |
| setup | action | Make the starting state | FAIL |  |  |
