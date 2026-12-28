// The first run (item 329), drawn with react-dom/server as smoke.test.tsx draws the first screen: Welcome, the name, and the two
// rows of chips. The view draws whatever flow it is given; the last test walks the setup on the app's own store and demo runtime
// to Home's hello.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang, type Lang } from "../i18n";
import { getStore } from "../state/store";
import { EMPTY_SHOP, type ShopProfile } from "./shop";
import type { FlowState, Making, Screen } from "./flow";
import { Onboarding, OnboardingView } from "./Onboarding";
import { HomePage } from "../pages/HomePage";
import { withoutTags } from "../withoutTags";

/** The text a person would read: tags and attribute values removed, entities decoded where tests compare them. */
const words = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const count = (html: string, needle: string) => html.split(needle).length - 1;
const noop = () => {};

const NORTHLIGHT: ShopProfile = { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["products"], places: ["line", "shopee"] };

function draw(screen: Screen, over: { draft?: ShopProfile; problems?: "name"[]; making?: Making; lang?: Lang; connected?: boolean; offline?: boolean } = {}) {
  const lang = over.lang ?? "en";
  setLang(lang);
  const flow: FlowState = { screen, draft: over.draft ?? NORTHLIGHT, problems: over.problems ?? [], making: over.making ?? null };
  return renderToString(<OnboardingView flow={flow} lang={lang} connected={over.connected} offline={over.offline} onEvent={noop} onLang={noop} onMake={noop} />);
}

/** The buttons in the row under a page, in order, by their words. */
const footButtons = (html: string) =>
  [...(/data-testid="frun-foot"[^>]*>(.*?)<\/div>/s.exec(html)?.[1] ?? "").matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => words(m[1]).trim());

describe("Welcome", () => {
  afterEach(() => setLang("en"));

  it("offers two ways in, Connected and Practice, each named with what it means for a person, and keeps the canvas's promise", () => {
    const html = draw("welcome");
    const text = words(html);
    expect(html).toContain('data-testid="first-run"');
    expect(html).toMatch(/<h1[^>]*>.*Manut AI<\/h1>/s);
    expect(text).toContain("One app for your work: ask, and your team does it.");
    // item 231: the choice between signing in and Practice, each with its one line, and no more "comes later"
    expect(html).toMatch(/<section class="way"[^>]*data-testid="frun-way-connected"><h2 id="frun-way-connected">Connected<\/h2><p>Your real account, or your business&#x27;s\. What your team does shows here, and nothing is sent, posted or paid until you approve it\.<\/p>/);
    expect(html).toMatch(/<section class="way"[^>]*data-testid="frun-way-practice"><h2 id="frun-way-practice">Practice<\/h2><p>A sample workspace to try the app on this computer\. Nothing in it reaches anyone real\.<\/p>/);
    expect(text).not.toContain("Signing in comes later");
    // Practice's button is the one that goes on, inside Practice's own card, with what stays where and the offline sample rehearsal entry
    expect(html).toMatch(/data-testid="frun-way-practice">.*<button type="button" class="btn dark big"[^>]*data-testid="frun-continue"[^>]*>Continue on this computer<\/button>.*data-testid="frun-practice-rehearsal".*<p class="fnote">Everything you set up here stays on this computer\.<\/p><\/section>/s);
    expect(count(html, 'data-testid="frun-continue"')).toBe(1);
    expect(count(html, 'data-testid="frun-practice-rehearsal"')).toBe(1);
    expect(text).toContain("Nothing is sent, posted or paid until you approve it.");
    // the canvas's other sign-in buttons would do nothing, so none is drawn
    for (const w of ["Continue with LINE", "Continue with Google", "Use email"]) expect(text, w).not.toContain(w);
    // nothing else to press besides Continue, Try a sample reply, and the five languages
    expect(count(html, "<button")).toBe(7);
    expect(html).not.toContain('class="stepper"');
    expect(text).not.toContain("Skip for now");
  });

  it("says that signing in is not set up where the app runs no API, rather than offer a sign-in to nothing", () => {
    // this suite's app starts on Practice and no API address is saved, as a fresh install does
    const html = draw("welcome");
    expect(html).toMatch(/data-testid="signin-noapi"[^>]*>.*Signing in isn&#x27;t set up on this computer yet\. For now, try Practice\./s);
    // no form: neither Developer's pretend flow nor a real one
    for (const id of ["dev-email", "dev-email-address", "dev-email-send", "dev-sign-out"]) expect(html, id).not.toContain(`data-testid="${id}"`);
    // and no pretend code is offered as a sign-in
    expect(words(html)).not.toContain("pretend code");
  });

  it("leaves Practice out where the app runs a Connected API, and puts the button to go on in the Connected card", () => {
    const html = draw("welcome", { connected: true });
    expect(html).not.toContain('data-testid="frun-way-practice"');
    expect(words(html)).not.toContain("A sample workspace");
    // the one way in has the one button, inside its card
    expect(html).toMatch(/data-testid="frun-way-connected">.*data-testid="frun-continue".*<\/section>/s);
    expect(count(html, 'data-testid="frun-continue"')).toBe(1);
    expect(words(html)).toContain("Your real account");
  });

  it("names Practice and Connected in each language the app has, in that language's own dictionary", () => {
    for (const l of LANGS) {
      const text = words(draw("welcome", { lang: l }));
      for (const k of ["signin.practice", "signin.connected", "onb.welcome.stays", "onb.welcome.noApi", "dev.practice", "dev.connected"] as const) {
        expect(text, `${l} ${k}`).toContain(words(DICT[l][k]).trim());
      }
    }
    // not English standing in for a language that has its own words
    const ja = words(draw("welcome", { lang: "ja" }));
    expect(ja).toContain("あなた自身、またはあなたのビジネスの本物のアカウントです。");
    expect(ja).not.toContain("Your real account");
  });

  it("offers the app's own languages, each in its own words, with the one in use pressed", () => {
    const html = draw("welcome", { lang: "ja" });
    expect(html).toMatch(/role="group" aria-label="言語"/);
    const langs = [...html.matchAll(/<button[^>]*class="fchip"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(langs).toEqual(["English", "ไทย", "한국어", "日本語", "中文"]);
    expect(html).toMatch(/aria-pressed="true" lang="ja"[^>]*data-testid="frun-lang-ja"/);
    expect(count(html, 'aria-pressed="true"')).toBe(1);
    expect(html).toContain("ไทย");
    expect(words(html)).toContain("このコンピューターで続ける");
  });
});


describe("Welcome, offline", () => {
  afterEach(() => setLang("en"));

  it("says signing in needs a connection, in the flow's words, and offers no form, for an app that runs a Connected API", () => {
    const html = draw("welcome", { connected: true, offline: true });
    expect(html).toMatch(/role="alert"[^>]*data-testid="frun-offline"[^>]*>You&#x27;re offline\. Signing in needs a connection\./);
    for (const id of ["dev-email", "dev-email-address", "signin-noapi"]) expect(html, id).not.toContain(`data-testid="${id}"`);
  });

  it("says nothing of it on Practice, which needs no connection", () => {
    expect(words(draw("welcome", { offline: true }))).not.toContain("You're offline");
  });
});

describe("the name page", () => {
  afterEach(() => setLang("en"));

  it("asks the one question, labels the field, focuses it on load and shows the menu's top as it will be", () => {
    const html = draw("name");
    expect(html).toMatch(/<h1 id="frun-title" tabindex="-1">What&#x27;s your workspace called\?<\/h1>/);
    expect(html).toMatch(/<label for="frun-name">Workspace name<\/label>/);
    expect(html).toMatch(/<input id="frun-name"[^>]*aria-describedby="frun-name-help"[^>]*value="Northlight Studio"/);
    expect(words(html)).toContain("You can change this later.");
    expect(html).toMatch(/class="fprev" aria-hidden="true" data-testid="frun-preview"><span class="fav">N<\/span><span class="fname">Northlight Studio<\/span>/);
    expect(footButtons(html)).toEqual(["Back", "Continue"]);
    // one question per page: no steps, no chips yet
    expect(html).not.toContain('class="stepper"');
    expect(html).not.toContain('role="checkbox"');
  });

  it("holds Continue off until there is a character, and draws no preview of nothing", () => {
    const empty = draw("name", { draft: { ...NORTHLIGHT, shop: "" } });
    expect(empty).toMatch(/<button type="submit" class="btn dark" disabled=""[^>]*data-testid="frun-next"/);
    expect(empty).not.toContain("frun-preview");
    expect(draw("name")).not.toMatch(/disabled=""[^>]*data-testid="frun-next"/);
  });

  it("says what is missing under the field when Continue was refused, and the field is described by it", () => {
    const html = draw("name", { draft: { ...NORTHLIGHT, shop: "" }, problems: ["name"] });
    expect(html).toMatch(/aria-invalid="true"/);
    expect(html).toMatch(/class="help err" id="frun-name-help"[^>]*>Type a name for your workspace\./);
  });

  it("counts down the last ten characters, and says the limit when it is reached", () => {
    expect(words(draw("name", { draft: { ...NORTHLIGHT, shop: "a".repeat(29) } }))).toContain("You can change this later.");
    expect(words(draw("name", { draft: { ...NORTHLIGHT, shop: "a".repeat(35) } }))).toContain("5 characters left");
    const full = draw("name", { draft: { ...NORTHLIGHT, shop: "a".repeat(40) } });
    expect(full).toMatch(/class="help err" id="frun-name-help"[^>]*>40 characters at most\./);
  });

  it("turns Continue off offline for a Connected app, with the reason beside it, and leaves Practice alone", () => {
    const off = draw("name", { connected: true, offline: true });
    expect(off).toMatch(/disabled=""[^>]*aria-describedby="frun-offline"[^>]*data-testid="frun-next"/);
    expect(words(off)).toContain("You're offline. Creating a workspace needs a connection.");
    expect(draw("name")).not.toContain("frun-offline");
  });
});

describe("the chips' page", () => {
  afterEach(() => setLang("en"));

  it("offers what you do and where people write as two groups of checkboxes, with the picks checked", () => {
    const html = draw("about");
    expect(html).toMatch(/<h1 id="frun-title" tabindex="-1">What do you do, and where do people write to you\?<\/h1>/);
    expect(count(html, 'role="group"')).toBe(2);
    expect(count(html, 'role="checkbox"')).toBe(12);
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="frun-does-products"/);
    expect(html).toMatch(/aria-checked="false"[^>]*data-testid="frun-does-food"/);
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="frun-place-line"/);
    expect(html).toMatch(/aria-checked="false"[^>]*data-testid="frun-place-facebook"/);
    const labels = [...html.matchAll(/role="checkbox"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(labels).toEqual(["Sell things", "Offer a service", "Food and drink", "Make content", "Write code", "Something else", "LINE", "Facebook", "Instagram", "Shopee", "Lazada", "In person"]);
    expect(footButtons(html)).toEqual(["Back", "Skip", "Continue"]);
  });

  it("shows a ring and Creating… on Continue while the workspace is made, and holds every other control", () => {
    const html = draw("about", { making: "making" });
    expect(html).toMatch(/aria-busy="true"[^>]*data-testid="frun-next"[^>]*><span class="ui-spin[^>]*><\/span> <!-- -->Creating…/);
    expect(count(html, "disabled=\"\"")).toBe(12 + 3);
  });

  it("says it could not make the workspace, announced, with the chips and Continue back to try again", () => {
    const html = draw("about", { making: "failed" });
    expect(html).toMatch(/role="alert"[^>]*data-testid="frun-make-err"[^>]*>Couldn&#x27;t create the workspace\. Nothing was made\./);
    expect(html).not.toMatch(/disabled=""/);
  });

  it("has the same words in each of the app's languages, in that language's own dictionary", () => {
    for (const l of LANGS) {
      const text = words(draw("about", { lang: l, making: "failed" }));
      for (const k of ["onb.about.title", "onb.about.lead", "onb.about.does", "onb.about.where", "onb.does.food", "onb.makeErr", "onb.skip", "onb.continue"] as const) {
        expect(text, `${l} ${k}`).toContain(words(DICT[l][k]).trim());
      }
    }
    expect(DICT.ja["onb.makeErr"]).not.toBe(DICT.en["onb.makeErr"]);
  });

  it("shows the split-panel step progress bar exposed to screen readers and the ask-first safety promise before entering Home (U2)", () => {
    const nameHtml = draw("name");
    expect(nameHtml).toContain('class="frun-split"');
    expect(nameHtml).toContain('data-testid="frun-step-bar"');
    // Aside itself must not hide the step progress bar from assistive technology; decorative children carry aria-hidden instead.
    expect(nameHtml).toMatch(/<aside class="frun-aside">/);
    expect(nameHtml).not.toMatch(/<aside[^>]*aria-hidden="true"/);
    expect(nameHtml).toContain('<div class="frun-brand-row" aria-hidden="true">');
    expect(nameHtml).toContain('<p class="frun-aside-title" aria-hidden="true">');
    expect(nameHtml).toContain('<p class="frun-aside-lead" aria-hidden="true">');
    expect(nameHtml).toContain('<div class="frun-cast" aria-hidden="true">');
    expect(words(nameHtml)).toContain("Step 1 of 2");

    const aboutHtml = draw("about");
    expect(aboutHtml).toMatch(/<aside class="frun-aside frun-aside-work">/);
    expect(aboutHtml).toContain('data-testid="frun-step-bar"');
    expect(words(aboutHtml)).toContain("Step 2 of 2");
    expect(aboutHtml).toContain('data-testid="frun-safe"');
    for (const id of ["msg", "post", "pay", "del"]) {
      expect(aboutHtml, id).toContain(`data-testid="frun-safe-${id}"`);
    }

    const src = readFileSync(new URL("./Onboarding.tsx", import.meta.url), "utf8");
    expect(src.indexOf('import "./onboardingU2.css"')).toBeGreaterThan(src.indexOf('import "./onboarding.css"'));
    expect(src.indexOf('import "./onboardingU2.css"')).toBeGreaterThan(src.indexOf('import { PracticeRehearsal }'));
  });
});

describe("the setup on the app's store", () => {
  afterEach(() => {
    setLang("en");
    vi.unstubAllGlobals();
  });

  it("opens on Welcome on a first run, walks to the chips, makes the workspace and ends on Home's hello with two cards", async () => {
    setLang("en");
    // The test node has no localStorage of its own: the workspace is made on this computer, so one is handed in.
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, String(v)), removeItem: (k: string) => void map.delete(k) });
    const store = getStore();
    await store.actions.init();
    const welcome = words(renderToString(<Onboarding />));
    expect(welcome).toContain("Continue on this computer");
    const a = store.actions;
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "name", value: "Northlight Studio" });
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "does", kind: "products" });
    a.firstRunDo({ type: "place", channel: "line" });
    expect(store.getState().ui.firstRun?.screen).toBe("about");
    await a.firstRunMake();
    expect(renderToString(<Onboarding />)).toBe("");
    const s = store.getState();
    expect(s.ui.view).toBe("home");
    expect(s.ui.hello).toEqual({ asks: false });
    const home = words(renderToString(<HomePage />));
    expect(home).toContain("Hi, I'm Manut. Where shall we start with Northlight Studio?");
    expect(home).toContain("Help me answer customers who write to me on LINE");
    expect(home).toContain("Write a post about something I sell this week");
    // the hello stands alone: neither the greeting nor the team's news (item 382a)
    expect(home).not.toMatch(/(Morning|Afternoon|Evening)[.,]/);
    expect(renderToString(<HomePage />)).not.toContain('data-testid="home-news"');
    expect(count(renderToString(<HomePage />), 'data-testid="nc-starter"')).toBe(2);
    expect(count(renderToString(<HomePage />), "nc-hello-asks")).toBe(0);
  });
});
