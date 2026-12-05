// The team's faces reach the phone (item 322): @manut/faces resolves here from its source, as the other workspace packages
// do, and draws the same face the desktop does. The phone's own screens put them on its pages later (item 330); this only
// holds that the package and its stylesheet can be imported as those screens will import them, so that item starts from a
// working import. What the faces look like and how they move is the package's own tests'.
import { FACE_STATES, FAMILY, MANUT_LOOK, face } from "@manut/faces";
import "@manut/faces/faces.css";
import { describe, expect, it } from "vitest";

describe("the team's faces on the phone", () => {
  it("draw from the shared package, in every state", () => {
    expect(FAMILY.manut).toBe(MANUT_LOOK);
    expect(FACE_STATES).toHaveLength(6);
    for (const st of FACE_STATES) expect(face("mali", st, 40), st).toMatch(new RegExp(`^<svg [^>]*width="40" height="40" class="mf" data-s="${st}"`));
  });
});
