# Item 238ic: the model menu's web proxy

Row 238ib drew the model menu with prices on the desktop; this row carries the same read and pick to the phone and `/app/` through the web's shop-scoped proxy.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | `GET /v1/web/chat/model?shop=` and `POST /v1/web/chat/model` with exactly `{ shop, model }` are two entries in the proxy's static table, forwarded to `/v1/chat/model` with the owner's session. No new handler, no new check. | The inner route already holds every rule (owner only, a priced model only, the audit); a second implementation would be a second way round. | Claude | Remove the table entry |
| 7 Dec 2026 | The web route adds no query keys beyond `shop`, and a POST allows no key beyond `shop` and `model`. | Matches the desktop's body, and the inner route refuses anything else, so a stray field fails at the edge with 400 and writes nothing. | Claude | Widen `keys` |
| 7 Dec 2026 | The phone's and `/app/`'s clients and the menu's screen are not part of this row. | This row is the proxy only (Size S); the screens are drawn when the owner's mobile model menu is planned. Nothing is shown that does not work. | Claude | Add a row for the screens |
