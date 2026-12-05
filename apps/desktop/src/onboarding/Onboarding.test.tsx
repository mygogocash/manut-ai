// The first-run setup, drawn with react-dom/server as smoke.test.tsx draws the first screen: Welcome, then the three
// steps in the design canvas's look (Onboarding.dc.html), made general by item 300: About you, what Buddy helps with,
// and Your team. The view draws whatever flow it is given; the last test walks the setup on the app's own store and
// demo runtime.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang, type Lang } from "../i18n";
import { getStore, viewedShopName } from "../state/store";
import { EMPTY_SHOP, type ShopProfile } from "./shop";
import type { FlowState, Problem, Screen } from "./flow";
import { Onboarding, OnboardingView } from "./Onboarding";
import { HomePage } from "../pages/HomePage";

/** The text a person would read: tags and attribute values removed, entities decoded where tests compare them. */
const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const count = (html: string, needle: string) => html.split(needle).length - 1;
const noop = () => {};

const FON: ShopProfile = { ...EMPTY_SHOP, person: "Fon", shop: "Bright Studio", does: "Brand design", kinds: ["writing", "customers"] };

function draw(screen: Screen, over: { draft?: ShopProfile; problems?: Problem[]; lang?: Lang; connected?: boolean } = {}) {
  const lang = over.lang ?? "en";
  setLang(lang);
  const flow: FlowState = { screen, draft: over.draft ?? FON, problems: over.problems ?? [] };
  return renderToString(<OnboardingView flow={flow} lang={lang} connected={over.connected} onEvent={noop} onLang={noop} onEnd={noop} />);
}

/** The buttons in the row under a step, in order, by their words. */
const footButtons = (html: string) =>
  [...(/data-testid="frun-foot"[^>]*>(.*?)<\/div>/s.exec(html)?.[1] ?? "").matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => words(m[1]).trim());

describe("Welcome", () => {
  afterEach(() => setLang("en"));

  it("offers two ways in, Connected and Practice, each named for anyone's work, and keeps the canvas's promise", () => {
    const html = draw("welcome");
    const text = words(html);
    expect(html).toContain('data-testid="first-run"');
    expect(html).toMatch(/<h1[^>]*>.*Manut AI<\/h1>/s);
    expect(text).toContain("One desktop app with an AI assistant, an AI team and an AI code editor for your work.");
    // item 231: the choice between signing in and Practice, each with its one line
    expect(html).toMatch(/<section class="way"[^>]*data-testid="frun-way-connected"><h2 id="frun-way-connected">Connected<\/h2><p>Your real account, or your business&#x27;s\. What your team does shows here, and nothing is sent, posted or paid until you approve it\.<\/p>/);
    expect(html).toMatch(/<section class="way"[^>]*data-testid="frun-way-practice"><h2 id="frun-way-practice">Practice<\/h2><p>A sample workspace to try the app on this computer\. Nothing in it reaches anyone real\.<\/p>/);
    // Practice's button is the one that goes on, inside Practice's own card, with what stays where
    expect(html).toMatch(/data-testid="frun-way-practice">.*<button type="button" class="btn dark big"[^>]*data-testid="frun-continue"[^>]*>Continue on this computer<\/button><p class="fnote">Everything you set up here stays on this computer\.<\/p><\/section>/s);
    expect(count(html, 'data-testid="frun-continue"')).toBe(1);
    expect(text).toContain("Nothing is sent, posted or paid until you approve it.");
    // the canvas's other sign-in buttons would do nothing, so none is drawn
    for (const w of ["Continue with LINE", "Continue with Google", "Use email"]) expect(text, w).not.toContain(w);
    // nothing else to press but the languages, and no steps yet
    expect(count(html, "<button")).toBe(5);
    expect(html).not.toContain('class="stepper"');
    expect(text).not.toContain("Skip for now");
    // item 300: the person never reads "shop"
    expect(text).not.toMatch(/\bshops?\b/i);
  });

  it("says that signing in is not set up where the app runs no API, rather than offer a sign-in to nothing", () => {
    // this suite's app starts on Practice and no API address is saved, as a fresh install does
    const html = draw("welcome");
    expect(html).toMatch(/data-testid="signin-noapi"[^>]*>.*Signing in isn&#x27;t set up on this computer yet\. For now, try Practice\./s);
    for (const id of ["dev-email", "dev-email-address", "dev-email-send", "dev-sign-out"]) expect(html, id).not.toContain(`data-testid="${id}"`);
    expect(words(html)).not.toContain("pretend code");
  });

  it("leaves Practice out where the app runs a Connected API, and puts the button to go on in the Connected card", () => {
    const html = draw("welcome", { connected: true });
    expect(html).not.toContain('data-testid="frun-way-practice"');
    expect(words(html)).not.toContain("A sample workspace");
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
    const ja = words(draw("welcome", { lang: "ja" }));
    expect(ja).toContain("サンプルのワークスペースです。");
    expect(ja).not.toContain("お店");
    expect(ja).not.toContain("A sample workspace");
  });

  it("offers the app's own languages, each in its own words, with the one in use pressed", () => {
    const html = draw("welcome", { lang: "ja" });
    expect(html).toMatch(/role="group" aria-label="言語"/);
    const langs = [...html.matchAll(/<button[^>]*class="fchip"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(langs).toEqual(["English", "한국어", "日本語", "中文"]);
    expect(html).toMatch(/aria-pressed="true" lang="ja"[^>]*data-testid="frun-lang-ja"/);
    expect(count(html, 'aria-pressed="true"')).toBe(1);
    expect(html).not.toContain("ไทย");
    expect(words(html)).toContain("このコンピューターで続ける");
  });
});

describe("the steps' frame", () => {
  afterEach(() => setLang("en"));

  it("has the brand, the three steps with the current one marked, and how far along the person is", () => {
    const html = draw("help");
    expect(html).toMatch(/<ol class="stepper" aria-label="Setup steps"/);
    expect(words(html)).toMatch(/1 About you 2 Manut's help 3 Your team/);
    expect(html).toMatch(/<li class="stp done"><i>1<\/i>About you<\/li>/);
    expect(html).toMatch(/<li class="stp now" aria-current="step"><i>2<\/i>Manut&#x27;s help<\/li>/);
    expect(html).toMatch(/<li class="stp"><i>3<\/i>Your team<\/li>/);
    expect(count(html, 'aria-current="step"')).toBe(1);
    expect(words(html)).toContain("Step 2 of 3");
  });

  it("places Back, Skip for now and Next as the canvas does, and ends on Open Manut AI", () => {
    expect(footButtons(draw("about"))).toEqual(["Back", "Skip for now", "Next"]);
    expect(footButtons(draw("help"))).toEqual(["Back", "Skip for now", "Next"]);
    expect(footButtons(draw("team"))).toEqual(["Back", "Open Manut AI"]);
    expect(draw("about")).toMatch(/<button type="button" class="lk"[^>]*>Skip for now<\/button><button type="submit" class="btn dark"[^>]*>Next<\/button>/);
    expect(draw("team")).toMatch(/<button type="button" class="btn dark"[^>]*data-testid="frun-open"[^>]*>Open Manut AI<\/button>/);
  });
});

describe("About you", () => {
  afterEach(() => setLang("en"));

  it("asks for the person's name, what they call their work, what they do and their role, all optional, holding what was typed", () => {
    const html = draw("about");
    const text = words(html);
    expect(html).toMatch(/<h1[^>]*>Tell Manut about you<\/h1>/);
    expect(text).toContain("Manut uses this to work the way you do. It stays on this computer, and you can change it later in Settings.");
    expect(html).toMatch(/<label for="frun-person">Your name <span class="mut">Optional<\/span><\/label><input id="frun-person"[^>]*value="Fon"/);
    expect(html).toMatch(/<label for="frun-shop">What you call your work <span class="mut">Optional<\/span><\/label><input id="frun-shop"[^>]*value="Bright Studio"/);
    expect(text).toContain("A company, a studio, or just your own name.");
    expect(html).toMatch(/<label for="frun-does">What you do <span class="mut">Optional<\/span><\/label><input id="frun-does"[^>]*placeholder="For example: a dental clinic, bookkeeping for small firms, or brand design"[^>]*value="Brand design"/);
    expect(html).toMatch(/<label for="frun-role">Your role <span class="mut">Optional<\/span><\/label><input id="frun-role"[^>]*placeholder="For example: owner, marketing lead or freelancer"/);
    // nothing on this step is required, so nothing is marked missing and no field is required
    expect(html).not.toContain("required");
    expect(html).not.toContain('aria-invalid="true"');
    // no channel or market is asked for
    for (const w of ["Shopee", "Lazada", "Where you sell", "What you sell"]) expect(text, w).not.toContain(w);
  });
});

describe("What Manut helps with", () => {
  afterEach(() => setLang("en"));

  it("offers the kinds of work as chips, the picked ones pressed", () => {
    const html = draw("help");
    const text = words(html);
    expect(html).toMatch(/<h1[^>]*>What should Manut help with\?<\/h1>/);
    expect(html).toMatch(/role="group" aria-labelledby="frun-kinds"/);
    const chips = [...html.matchAll(/<button type="button" class="fchip" aria-pressed="(true|false)"[^>]*>([^<]*)<\/button>/g)].map((m) => `${m[2]}:${m[1]}`);
    expect(chips).toEqual([
      "Writing and email:true",
      "Research and summaries:false",
      "Documents and spreadsheets:false",
      "Customer messages:true",
      "Social posts and marketing:false",
      "Planning and admin:false",
      "Coding:false",
    ]);
    expect(text).toContain("You can change this later in Settings.");
    // no channel is asked for during setup
    for (const w of ["LINE", "Shopee", "Which channel"]) expect(text, w).not.toContain(w);
  });

  it("says a kind is missing after a refused Next, where the person will hear it", () => {
    const html = draw("help", { draft: EMPTY_SHOP, problems: ["kinds"] });
    expect(html).toMatch(/<span class="help err" id="frun-kinds-help" aria-live="polite">Pick at least one kind of work.<\/span>/);
  });
});

describe("the setup's classes", () => {
  it("leave out the chat's global .hint, which would lift a line out of the page as a popover", () => {
    for (const screen of ["welcome", "about", "help", "team"] as const) expect(draw(screen), screen).not.toMatch(/class="hint"/);
    expect(draw("team")).toMatch(/<p class="fnote">You switch each one on from the Team screen/);
  });
});

describe("Your team", () => {
  afterEach(() => setLang("en"));

  it("offers only the members that fit the kinds picked, none added until the person presses Add, each in practice mode", () => {
    const html = draw("team");
    const text = words(html);
    expect(html).toMatch(/<h1[^>]*>Your team<\/h1>/);
    expect(text).toMatch(/Working for Bright Studio Drafts only, changes nothing/);
    // writing fits Pim and customer messages fit Nam; nothing picked fits Ton
    expect(html).toContain('data-testid="frun-team-nam"');
    expect(html).toContain('data-testid="frun-team-pim"');
    expect(html).not.toContain('data-testid="frun-team-ton"');
    expect(text).toMatch(/Nam Drafts replies to customers' messages Practice mode Add/);
    expect(text).toMatch(/Pim Drafts posts and captions Practice mode Add/);
    expect(count(html, '<span class="tag">Practice mode</span>')).toBe(2);
    // nobody is added for the person (item 237e)
    expect(html).toMatch(/<button type="button" class="btn" aria-pressed="false" aria-label="Add Nam"[^>]*data-testid="frun-add-nam">Add<\/button>/);
    expect(count(html, 'aria-pressed="true"')).toBe(0);
    expect(text).not.toMatch(/\bshops?\b/i);
  });

  it("shows a chosen member pressed, as Added", () => {
    const html = draw("team", { draft: { ...FON, members: ["pim"] } });
    expect(html).toMatch(/aria-pressed="true" aria-label="Add Pim"[^>]*data-testid="frun-add-pim">Added<\/button>/);
    expect(html).toMatch(/aria-pressed="false" aria-label="Add Nam"/);
  });

  it("says Manut handles the work alone when no member fits, and names the person before the work has a name", () => {
    const html = draw("team", { draft: { ...EMPTY_SHOP, kinds: ["research", "coding"] } });
    expect(html).not.toContain('class="tag"');
    expect(words(html)).toContain("Manut handles this work on its own. You can add members later on the Team screen.");
    expect(words(html)).toContain("Working for you");
    expect(words(draw("team", { draft: { ...EMPTY_SHOP, person: "Fon" } }))).toContain("Working for Fon");
  });
});

describe("the setup on the app's store", () => {
  afterEach(() => setLang("en"));

  it("opens on Welcome on a first run, walks the three steps and lands on Home naming the work", async () => {
    setLang("en");
    const store = getStore();
    await store.actions.init();
    const welcome = words(renderToString(<Onboarding />));
    expect(welcome).toContain("Continue on this computer");
    expect(welcome).toContain("A sample workspace to try the app on this computer.");
    const a = store.actions;
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "edit", field: "shop", value: "Bright Studio" });
    a.firstRunDo({ type: "next" });
    // a kind of work is needed before Your team
    a.firstRunDo({ type: "next" });
    expect(store.getState().ui.firstRun).toMatchObject({ screen: "help", problems: ["kinds"] });
    a.firstRunDo({ type: "kind", kind: "documents" });
    a.firstRunDo({ type: "next" });
    expect(store.getState().ui.firstRun?.screen).toBe("team");
    const text = words(renderToString(<Onboarding />));
    expect(text).toMatch(/Working for Bright Studio/);
    expect(text).toMatch(/Ton Drafts a daily summary of your numbers and flags what needs a look Practice mode Add/);
    expect(text).not.toContain("Kit");
    a.firstRunDo({ type: "member", name: "ton" });
    expect(store.getState().ui.firstRun?.draft.members).toEqual(["ton"]);
    // Open Manut AI lands on Home, the new-chat screen (item 324); the workspace's name is at the top of the side menu (item 323),
    // which reads it as viewedShopName does
    a.firstRunEnd();
    expect(renderToString(<Onboarding />)).toBe("");
    expect(store.getState().ui.view).toBe("home");
    expect(store.getState().ui.shop).toMatchObject({ shop: "Bright Studio", kinds: ["documents"], members: ["ton"] });
    expect(words(renderToString(<HomePage />))).toContain("What can I help with?");
    expect(viewedShopName(store.getState())).toBe("Bright Studio");
  });
});
