# Message

The owner's message, an answer, and the states between.

- **Owner**: right-aligned, `soft` fill, radius `rad-xl`, text `ask` (15px).
- **Answer**: no bubble. The member's face (32px) sits beside it only when that member says something; Manut's answers show Manut.
- **Answer row** under the last answer: Copy, Regenerate (resends through the normal send, so approvals still ask, #437), and the turn's cost in exact satang (#382).
- **Working line**: one shimmer line saying what is happening now ("Reading 3 earlier chats…"); it rolls through words while the turn runs; with reduced motion it is plain second-line text.
- **Error**: an `errbg` line that says what went wrong in plain words and one way forward (Try again). It does not shake or bounce.
