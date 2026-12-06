# Item 238i: Buddy's model for each team

The owner allowed dearer models on 6 Dec 2026 (`docs/decisions/2026-12-06-owner-answers.md`, "yes to all"): the default stays the cheap model, the person picks per team, and every call counts against the team's cap in satang.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 6 Dec 2026 | Choosing a model asks nothing (no approval). It is the owner's own setting, audited as `chat.model_changed` with the model's name, and every message is still held against the monthly cap before it is made. | A choice moves no money by itself; the cap is the money limit and the gateway holds each call's worst case before making it. `docs/connected-writes.md` (7) designed it without an approval. | Claude | Open an approval in `chatModel` before the write |
| 6 Dec 2026 | A kept model the price table no longer holds falls back to Haiku in the chat, and the menu reads as Haiku. | The gateway refuses an unpriced model, so the owner would be locked out of chat until they chose again. | Claude | Answer `chat_unavailable` instead in `modelOf` |
| 6 Dec 2026 | `GET /v1/chat/model` also answers `inputSatangPerMillion` and `outputSatangPerMillion`, whole satang rounded up from the price table's micros at the meter's own rate. | The menu must show a price in satang, and the desktop must not do the money arithmetic or use a float. A missing rate answers 503 `not_configured` as the budget route does. | Claude | Drop the two fields |
| 6 Dec 2026 | The route is open with the chat's switch off, like the pin. | A choice sends nothing; only a message costs. | Claude | Add the switch check |
| 6 Dec 2026 | The desktop's menu (Connected's `models` capability and the price line) is split to row 238ib. | It needs four dictionaries, the picker's layout and a browser spec: a slice of its own. The web proxy `/v1/web/chat/model` is not added; no web screen asks for it yet. | Claude | Build 238ib |
