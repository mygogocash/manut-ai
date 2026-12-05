// What a row says about its own saving, and about having no server to reach (item 326): the states of the flow's "The Settings window"
// (loading ring, "Saved", "Couldn't save" under the name with the old value back, "Offline" in place of the value), drawn by `Row` and
// styled by settings.css.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { Row } from "./DevRow";
import type { SaveView } from "./window/save";

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

// React's server output marks text it joined with an empty comment; a reader sees one sentence, so the test does too
const plain = (html: string) => html.replace(/<!-- -->/g, "");

const draw = (save?: SaveView, offline?: boolean) =>
  plain(
    renderToString(
      <Row title="Time zone" hint="Used for quiet hours" save={save} offline={offline}>
        <button type="button">Bangkok</button>
      </Row>,
    ),
  );

describe("a row that does not save", () => {
  it("is drawn as it always was: its name, its note, its control, and nothing about saving", () => {
    const html = draw();
    expect(html).toContain("<b>Time zone</b>");
    expect(html).toContain("Used for quiet hours");
    expect(html).toContain("<button");
    expect(html).not.toMatch(/row-save|row-why|row-offline/);
  });
});

describe("a row that saves", () => {
  it("keeps its place for the words even when there are none, as a polite live region a screen reader is already on", () => {
    const html = draw({ phase: "idle" });
    expect(html).toMatch(/<span[^>]*role="status"[^>]*data-phase="idle"[^>]*data-testid="row-save"[^>]*><\/span>/);
    expect(html).toContain("<button");
  });

  it("shows a ring where the value is while the change is saved, and says so to a screen reader", () => {
    const html = draw({ phase: "saving" });
    expect(html).toMatch(/data-phase="saving"/);
    expect(html).toMatch(/class="k-vh">Saving</);
    expect(html).not.toContain(">Saved<");
  });

  it("says Saved by the row once it is saved", () => {
    const html = draw({ phase: "saved" });
    expect(html).toMatch(/data-phase="saved"[^>]*>Saved<\/span>/);
    expect(html).not.toContain("row-why");
  });

  it("says Couldn't save under the row's own name with the reason, as an alert, while its control is still there for another try", () => {
    const html = draw({ phase: "failed", why: "The server said no." });
    const nameColumn = html.indexOf('class="st-k"');
    const why = html.indexOf('data-testid="row-why"');
    const valueColumn = html.indexOf('class="st-v"');
    expect(nameColumn).toBeGreaterThanOrEqual(0);
    // the line is in the name's column (under the name and its note), not in a strip of its own after the row
    expect(why).toBeGreaterThan(html.indexOf("Used for quiet hours"));
    expect(why).toBeLessThan(valueColumn);
    expect(html).toMatch(/role="alert"[^>]*data-testid="row-why"[^>]*>Couldn’t save\. The server said no\.</);
    expect(html).toContain("<button");
  });

  it("says Try again when there is no reason to give", () => {
    expect(draw({ phase: "failed", why: null })).toMatch(/data-testid="row-why"[^>]*>Couldn’t save\. Try again\.</);
  });

  it("says nothing of a failure the next try has already cleared", () => {
    expect(draw({ phase: "saving" })).not.toContain("row-why");
  });
});

describe("a row that needs the server when there is none", () => {
  it("says Offline in place of its value, and is not drawn as a control, so there is nothing to press and nothing greyed", () => {
    const html = draw(undefined, true);
    expect(html).toMatch(/class="st-val st-off" data-testid="row-offline">Offline</);
    expect(html).not.toContain("<button");
    expect(html).not.toMatch(/disabled|aria-disabled/);
  });

  it("says Offline even for a row that was given no control at all", () => {
    const html = plain(renderToString(<Row title="Spending limit" offline />));
    expect(html).toContain('class="st-v"');
    expect(html).toContain(">Offline<");
  });

  it("says it in the page's language", () => {
    setLang("ja");
    expect(draw(undefined, true)).toContain(">オフライン<");
  });
});

describe("the row's saving words in the stylesheet", () => {
  const css = readFileSync(join(__dirname, "settings.css"), "utf8");
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`);
    expect(at, selector).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf("}", at));
  };

  it("draws the reason in the danger red and 'Saved' in the quiet text, at a step of the type scale", () => {
    expect(rule(".st-k span.st-why")).toContain("color: var(--danger)");
    expect(rule(".st-k span.st-why")).toContain("font-size: var(--fs-12-5)");
    expect(rule(".st-save")).toContain("color: var(--aui-muted)");
    expect(rule(".st-val.st-off")).toContain("color: var(--aui-muted)");
  });

  it("never hides the live region, so a screen reader hears Saved when it appears; empty, it only gives up its margin", () => {
    expect(rule(".st-save")).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    expect(rule(".st-save:empty")).toContain("margin-right: 0");
  });
});
