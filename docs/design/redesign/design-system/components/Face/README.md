# Face

A member of the Manut family: the brand logo itself, in the member's own colours, with one thing it wears for its job.

Draw it with `ManutUI.fam()` (or `ManutUI.paint(root)`, which fills every element with `data-m` and `data-s` inside `root`; it does not paint `root` itself, so pass the parent of a face you just added). `paint` only fills an element that has no child nodes, which is how it leaves a face it already drew alone, so write the element empty: `<span class="m-face" data-m="mali" data-s="idle"></span>` with no space or line break inside. It is the logo's exact silhouette, frame, 115.2 corner and 28-unit round stroke, with details cut out in the ground colour, as the logo cuts out its tick.

**States** (`data-s`), under the motion rules:

| State | Face | Moves |
| --- | --- | --- |
| idle | the logo's tick is the eye | still |
| work | a focused eye, a laptop | a 1s typing bob, **loops**: the only state that does |
| ask (needs you) | an open eye, a raised brow, one hand up | **still**; it never bounces |
| done | a happy eye and a smile | both hands up once, 0.9s |
| join | a smile | one wave, 0.9s |
| paused | greyed | still |

**Sizes**: 16px in a sidebar row (the tick still reads), 24px in a list, 32–40px beside an answer, 84–120px on My team and the look editor. Below 24px use the state dot (`.dot`) instead of relying on the drawing.

**People are round, members are rounded squares.** A human (owner, helper) is the silhouette in a circle with no accessory, so nobody mistakes an AI member for a person.

The "Faces move" switch and reduced motion both stop every move; the face then shows the state's still drawing.
