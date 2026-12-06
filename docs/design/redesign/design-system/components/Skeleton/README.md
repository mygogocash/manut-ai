# Skeleton

Loading placeholders in the shape of what is coming.

- Used for lists, cards and pages while they load; the Loading move (1.6s) loops until content arrives, then content replaces it with no fade.
- Under 300ms, show nothing. Over 10s, add a line saying what is slow ("Still loading from the Mac Studio").
- Reduced motion: plain `aui-subtle` blocks, still.
