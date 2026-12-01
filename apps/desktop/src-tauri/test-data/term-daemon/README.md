# Terminal daemon compatibility fixtures

`manifest-v1.json` is 153b's unchanged protocol golden, including the future lane kind. Its opaque empty mode bytes
were never a running terminal snapshot. The terminal adopter refuses lane pipes until 153h supplies their owner.

`handover-0.1.1-v1.json` freezes the terminal and tombstone records from that golden with 153c/153e's valid mode payload
from `modes-v1.json`. It models the previous implementation on this branch, 153e, at package version 0.1.1. Retained
output is the ten bytes `old\n\x1b[?200` for the running terminal, ending in the snapshot's unfinished CSI,
and empty for the tombstone. The compatibility test substitutes
only the running stand-in's kernel pid and start time, sends the fixture through the actual framed SCM_RIGHTS path,
adopts it, and compares records, metadata, modes, retention and tombstone.

There has been no released terminal daemon yet. This is a previous-implementation stand-in, not evidence of a signed
release-to-release update. The first signed release must keep this v1 fixture; the next manifest layout must keep its
own golden and a reader for the previous release. Do not invent a v0 or silently change a released layout.
