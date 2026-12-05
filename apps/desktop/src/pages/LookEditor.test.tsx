// The look editor as it opens (item 322), drawn with react-dom/server as the other component tests are: the face large with the
// words it is read by, the colours and the things as radio groups named by their legends, the name, and Save; and the states
// the flow names that the editor opens in: offline (Save waits and says why), a helper's (nothing to choose) and Manut's own face
// (cannot be changed). What a press does (repainting, saving, the question on closing) is e2e/faces.spec.ts's.
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { Bot, ShopRow } from "../lib/protocol";
import { forgetStartedRuntime } from "../runtime";
import { RUNTIME_KEY } from "../runtime/setting";
import { getStore } from "../state/store";
import { LookEditorCard } from "./LookEditor";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const draw = (member: string) => renderToString(<LookEditorCard member={member} onClose={() => {}} onSaved={() => {}} />);
/** The values of a radio group's chosen radios, read from its inputs whatever the order of their attributes. */
const checkedIn = (html: string, group: string) =>
  [...html.matchAll(/<input [^>]*>/g)].map((m) => m[0]).filter((i) => i.includes(`-${group}"`) && i.includes('checked=""')).map((i) => /value="([^"]+)"/.exec(i)?.[1]);
const bot = (name: string, display_name: string) => ({ name, display_name, status: "online", running: false }) as unknown as Bot;

beforeEach(() => {
  setLang("en");
  const s = getStore();
  s.dispatch({ type: "bots", bots: [bot("buddy", "Manut"), bot("nam", "Nam"), bot("stock", "Stock")] });
  s.dispatch({ type: "shops", list: [], current: null, left: [] });
  s.dispatch({ type: "conn", status: "open" });
});
afterEach(() => {
  setLang("en");
  vi.unstubAllGlobals();
  forgetStartedRuntime();
});

describe("the look editor", () => {
  it("opens on the member's face, read by its look, with the colours, the things and the name to choose", () => {
    const html = draw("nam");
    expect(html).toMatch(/role="dialog" aria-modal="true" aria-labelledby="[^"]+" data-testid="look-editor" data-member="nam"/);
    expect(words(html)).toContain("Edit Nam's look");
    // the face large, an image read by the look's words
    expect(html).toMatch(/class="ui-av le-face" style="width:144px;height:144px" data-s="idle" role="img" aria-label="Nam, peach, with a headset" data-testid="look-preview"><svg [^>]*width="144"/);
    // the colours: a radio group named Colour, each radio named by its colour, Nam's own peach chosen
    expect(html).toMatch(/<fieldset class="le-set"><legend>Colour<\/legend>/);
    for (const c of ["Peach", "Sky", "Mint", "Lilac", "Butter", "Rose", "Aqua"]) expect(html, c).toMatch(new RegExp(`type="radio"[^>]*aria-label="${c}"`));
    expect(checkedIn(html, "colour")).toEqual(["peach"]);
    // the things: a radio group named Accessory, each a small face wearing it in the chosen colour, its name beside it
    expect(html).toMatch(/<legend>Accessory<\/legend>/);
    expect(checkedIn(html, "thing")).toEqual(["headset"]);
    for (const a of ["None", "Headset", "Cap", "Glasses", "Beret", "Coin", "Flower", "Bow tie"]) expect(words(html), a).toContain(a);
    expect(html.match(/class="ui-av le-acc-f"/g)).toHaveLength(8);
    // the name, its id kept, and Save with its keys
    expect(html).toMatch(/<input class="le-in" maxLength="64" placeholder="nam" data-testid="look-name" value="Nam"\/>/);
    expect(words(html)).toContain("Its ID stays nam");
    expect(html).toMatch(/<button type="button" class="upd-dlg-btn primary" aria-keyshortcuts="Meta\+Enter Control\+Enter" data-testid="look-save">Save<\/button>/);
    expect(html).toContain('data-testid="look-cancel"');
    expect(html).not.toMatch(/data-testid="look-(why|error|unsaved)/);
  });

  it("opens a member the person added on the free colour it wears, wearing nothing", () => {
    const html = draw("stock");
    expect(checkedIn(html, "thing")).toEqual(["none"]);
    expect(html).toMatch(/aria-label="Stock, [a-z]+" data-testid="look-preview"/);
  });

  it("offline: the choices stay open to try, and Save waits, saying why", () => {
    getStore().dispatch({ type: "conn", status: "closed" });
    const html = draw("nam");
    expect(html).toMatch(/<button type="button" class="upd-dlg-btn primary" disabled="" aria-describedby="[^"]+-why"[^>]*data-testid="look-save">/);
    expect(html).toMatch(/data-testid="look-why-offline">You&#x27;re offline\. Save comes back when the app is connected\.</);
    expect(html).toMatch(/<fieldset class="le-set"><legend>Colour/);
  });

  it("for a helper: nothing to choose, the flow's words, and only Close", () => {
    const shop = { id: "s1", name: "Somchai Shop", role: "helper", owner: "Somchai" } as unknown as ShopRow;
    getStore().dispatch({ type: "shops", list: [shop], current: "s1", left: [] });
    const html = draw("nam");
    expect(html).toMatch(/<fieldset class="le-set" disabled="">/);
    expect(words(html)).toContain("Helpers can't edit looks.");
    expect(html).toContain('data-testid="look-close"');
    expect(html).not.toContain('data-testid="look-save"');
  });

  it("on a runtime that cannot rename members (Connected, for now): the name as it is, read-only, says why, and Save stays open for a look", () => {
    // the app started on Connected, as runtime.test.ts starts it: the saved choice read once at start
    const saved = new Map<string, string>([[RUNTIME_KEY, JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" })]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
    forgetStartedRuntime();
    const html = draw("nam");
    expect(html).toMatch(/<input class="le-in" maxLength="64" placeholder="nam" readOnly="" data-testid="look-name" value="Nam"\/>/);
    expect(html).toContain('data-testid="look-name-fixed">Connected mode can&#x27;t rename members yet. The look still saves.<');
    expect(words(html)).not.toContain("Its ID stays");
    // the colours and the things are still there to choose, and Save is open: the look is kept on this computer
    expect(html).toMatch(/<fieldset class="le-set"><legend>Colour/);
    expect(html).toMatch(/<button type="button" class="upd-dlg-btn primary" aria-keyshortcuts="Meta\+Enter Control\+Enter" data-testid="look-save">Save<\/button>/);
    // and on the runtime it started with, which renames, the name is a field again
    forgetStartedRuntime();
    vi.unstubAllGlobals();
    expect(draw("nam")).toMatch(/<input class="le-in" maxLength="64" placeholder="nam" data-testid="look-name" value="Nam"\/>/);
  });

  it("for Manut: the logo as it is, read by its name, with nothing to choose, since it cannot be changed", () => {
    const html = draw("buddy");
    expect(words(html)).toContain("Manut's own face can't be changed.");
    // the logo on its own ground, read by Manut's name: never the set's first colour (peach), which a draft falls back to
    // for a look that is not of the set
    expect(html).toMatch(/class="ui-av le-face" style="width:144px;height:144px" data-s="idle" role="img" aria-label="Manut" data-testid="look-preview">/);
    expect(html).toContain('fill="#E3E1DB"');
    expect(html).not.toContain("#F6D5CB");
    // no colour, thing or name to choose, so no radio says Manut wears one
    expect(html).not.toContain('type="radio"');
    expect(html).not.toContain('data-testid="look-name"');
    expect(html).toContain('data-testid="look-close"');
    expect(html).not.toContain('data-testid="look-save"');
    // with Manut not listed yet (the team still loading), it still says Manut, never the wire id buddy (item 320)
    getStore().dispatch({ type: "bots", bots: [bot("nam", "Nam")] });
    const unlisted = draw("buddy");
    expect(words(unlisted)).toContain("Edit Manut's look");
    expect(unlisted).toContain('aria-label="Manut"');
    expect(words(unlisted)).not.toContain("buddy");
  });

  it("reads in every language the app has", () => {
    for (const l of ["ja", "ko", "zh"] as const) {
      setLang(l);
      const text = words(draw("nam"));
      for (const w of ["Colour", "Accessory", "Edit Nam's look", "Peach"]) expect(text, `${l}: ${w}`).not.toContain(w);
    }
  });
});
