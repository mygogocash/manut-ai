// The search index and the pages it stands for (item 167i): `entries.ts` names each page's rows by dictionary keys and `Row` finds
// its line by the name it draws, so a row a page draws with no line is held back for ever while a search is on, and a line no row
// answers to is counted in Settings' list and never shown. This draws every page as it opens, with nothing typed, and holds the
// two to each other, naming the few rows that come only with a state, a system or a person's own data.
import { beforeAll, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { CATALOG } from "@manut/model-catalog";
import { setLang, t } from "../../i18n";
import { SEARCH_PAGE_IDS, SEARCH_PAGES } from "./entries";
import { forgetIndex, hasLine } from "./find";
import { clearSettingsQuery } from "./state";

const noop = () => {};
// `&amp;` is read last: the text `&lt;` is drawn as `&amp;lt;`, and read first it would come out as `<` (item 203).
const text = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** The name each row of a page draws: its bold title, else its note when it has no title. */
function drawnRows(html: string): string[] {
  const body = html.slice(html.indexOf('class="st-body"'));
  const out: string[] = [];
  for (const m of body.matchAll(/<div class="st-row"[^>]*><div class="st-k">(?:<b>([^<]*)<\/b>)?(?:<span[^>]*>([^<]*)<\/span>)?/g)) {
    const id = m[1] ?? m[2];
    if (id) out.push(text(id));
  }
  return out;
}

/** Rows a page draws that no line stands for, and why: they are the person's own things or the words of a state. */
const OWN: Record<string, string[]> = {
  // what the sign-in group says when the app runs no API (item 231): in place of the sign-in, which comes with a session
  general: ["Signing in isn't set up on this computer yet. To work on your real account, open Settings, go to the Developer page and choose Connected."],
  // each provider's name heads its key part (items 304, 394, 396): a name is no setting to search for, and the head is not a `Row`, so a
  // search never holds it back
  ai: CATALOG.providers.map((p) => p.name),
  // what Practice says in place of a form's fields
  developer: [
    "Practice: nothing is sent and nothing is kept. Try signing in with a pretend code.",
    "Practice: the workspace is made on this computer only. Nothing is sent, and it goes when the app closes.",
  ],
};

/** A row whose name is the person's own, drawn for the line of its note (`Row`'s `as`). */
const ALIAS: Record<string, Record<string, string>> = {
  general: { "Not set up yet": "Its name, what you do and where people write to you, kept on this computer." },
};

/** Pages a render in node cannot draw: the page reads the Mac's shell as it draws. The Playwright spec draws them. */
const NOT_IN_NODE: Record<string, string> = {
  remote: "its state is read from the Mac's remote link, and a render to a string has no server snapshot for it",
};

/** Lines whose row a page draws only with a state this draw does not have (a system, an edition, a read that has finished, a switch
 *  that is on): the page says when in its code, and the Playwright spec for search draws them in the app. */
const WITH_STATE: Record<string, string[]> = {
  voice: ["Language you speak", "Where speech becomes text", "Voice for answers", "Microphone", "Speech recognition"],
  terminal: ["Default shell"],
  computer: ["Computer use", "Accessibility", "Screen capture", "Snapshot key", "Keys", "Picture of the window"],
  mcp: ["Let other programs ask"],
  // drawn once the editors on this Mac are read
  developer: ["Editor"],
};

describe("the search index and the rows the pages draw", () => {
  let Settings: (p: { page: string; onClose: () => void }) => ReactElement;
  beforeAll(async () => {
    setLang("en");
    forgetIndex();
    const { getStore } = await import("../../state/store");
    Settings = (await import("../Settings.slot")).default as typeof Settings;
    await getStore().actions.init();
  }, 30_000);

  for (const id of SEARCH_PAGE_IDS.filter((p) => !NOT_IN_NODE[p])) {
    it(`${id}: every row it draws has a line, and every line has a row`, () => {
      clearSettingsQuery();
      const drawn = drawnRows(renderToString(<Settings page={id} onClose={noop} />)).map((d) => ALIAS[id]?.[d] ?? d);
      const lines = SEARCH_PAGES[id].rows().filter((e) => !e.when || e.when()).map((e) => t((e.as ?? e.title ?? e.hint)!));
      const unlined = drawn.filter((d) => !hasLine(id, d) && !(OWN[id] ?? []).includes(d));
      expect(unlined, `rows ${id} draws that the index does not know`).toEqual([]);
      const unmet = lines.filter((l) => !drawn.includes(l) && !(WITH_STATE[id] ?? []).includes(l));
      expect(unmet, `lines of ${id} that no row answers to`).toEqual([]);
    });
  }
});
