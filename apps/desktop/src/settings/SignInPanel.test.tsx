// Signing in where an owner looks for it (item 231, issue #211): the one sign-in on the first run's Welcome and in Settings ›
// General (SignInPanel.tsx), Practice and Connected in an owner's words wherever the person chooses between them, and the
// rows Settings › Developer shares with both. The views use no hooks, so a test calls them as plain functions and walks the
// elements, as EmailSignIn.test.tsx does; the part with hooks is drawn with react-dom/server over a session and a runtime this
// file stands in for (what the app started on is global state, and a test for each state needs each).
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import type { RuntimeKind } from "../runtime";
import type { SignInState } from "../runtime/http/session";
import type { FlowState } from "../onboarding/flow";
import { Onboarding, OnboardingView, Welcome } from "../onboarding/Onboarding";
import { EMPTY_SHOP } from "../onboarding/shop";
import { DeveloperView } from "./DeveloperPage";
import { EmailSignIn } from "./EmailSignIn";
import { forgetIndex, searchSettings } from "./search/find";
import {
  RestartRow,
  RuntimeWords,
  SignedInRow,
  SignInGroup,
  SignInPanel,
  SignInPanelView,
  SignOutConfirm,
  keepsOpens,
  signedInTitle,
  signedOutNotice,
  type SignInPanelViewProps,
} from "./SignInPanel";
import { withoutTags } from "../withoutTags";

// What the app runs, as this file says it: the API it started on, its session, and the kind of runtime. Everything else of
// both modules is real, so the panel still draws the real EmailSignIn and the real rows.
const run = vi.hoisted(() => ({ origin: null as string | null, session: null as SignInState | null, kind: "mock" as RuntimeKind }));
vi.mock("../runtime/link", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime/link")>()),
  startedOrigin: () => run.origin,
  signInOrigin: () => run.origin,
  useSignIn: () => run.session,
}));
vi.mock("../runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime")>()),
  runtimeKind: () => run.kind,
}));

const ORIGIN = "https://api.example.com";
const SIGNED_OUT: SignInState = { kind: "signed_out" };
const SIGNED_IN: SignInState = { kind: "signed_in", tenant: "email:3f2a91", signedInAt: 0 };
const noop = () => {};
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The sign-in by email's form, whole, as it is drawn wherever it is. */
const form = (html: string) => /<form class="dev-mail".*?<\/form>/s.exec(html)?.[0];
/** The rows of a group, each from its opening tag to the next row's. */
const rowsOf = (html: string) => html.split('<div class="st-row"').slice(1).map((r) => `<div class="st-row"${r}`);

/** Every element of this type in a tree of elements, with no component drawn: one that uses hooks cannot be called outside a render. */
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n) => find(n, type));
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [...(el.type === type ? [el] : []), ...find(el.props.children as ReactNode, type)];
}

const WELCOME: FlowState = { screen: "welcome", draft: EMPTY_SHOP, problems: [], making: null };
const welcome = (connected: boolean) =>
  renderToString(<OnboardingView flow={WELCOME} lang="en" connected={connected} onEvent={noop} onLang={noop} onMake={noop} />);

const view = (over: Partial<SignInPanelViewProps> = {}): SignInPanelViewProps => ({
  signIn: null,
  noApi: "signin.noApi",
  notTold: false,
  restart: false,
  email: <form data-testid="the-form" />,
  onSignOut: noop,
  onRestart: noop,
  ...over,
});
const draw = (over: Partial<SignInPanelViewProps> = {}) => renderToString(<SignInPanelView {...view(over)} />);

beforeEach(() => {
  setLang("en");
  run.origin = null;
  run.session = null;
  run.kind = "mock";
});
afterEach(() => setLang("en"));

describe("with no API to sign in to", () => {
  it("says so in the place's own words, and draws no form: Practice has nothing to sign in to", () => {
    const general = draw({ noApi: "signin.noApi" });
    expect(words(general)).toBe("Signing in isn't set up on this computer yet. To work on your real account, open Settings, go to the Developer page and choose Connected.");
    expect(general).toContain('data-testid="signin-noapi"');
    expect(general).not.toContain("the-form");
    // the first run's Welcome says what to do there, where Developer is not yet in reach
    expect(words(draw({ noApi: "onb.welcome.noApi" }))).toBe("Signing in isn't set up on this computer yet. For now, try Practice.");
  });

  it("offers the restart in place of that line when Connected is saved and the app has not started on it", () => {
    const html = draw({ restart: true });
    expect(html).not.toContain("signin-noapi");
    expect(html).toMatch(/data-testid="dev-restart"[^>]*>Restart to apply</);
    expect(words(html)).toContain("Restarting stops lane scripts, other agents' chats, and extra split panes in the bottom panel; your terminals and each bottom-panel tab's active shell carry on, and Claude Code and Codex chats can too, except a helper's; one that cannot is paused.");
  });

  it("offers that restart as opening the person's workspace when signing in at the build's API saved it (item 305)", () => {
    const html = draw({ signIn: SIGNED_IN, restart: true, opens: true });
    expect(html).toMatch(/data-testid="dev-restart"[^>]*>Open your workspace</);
    expect(words(html)).toContain("You're signed in. Your workspace opens when Manut AI starts again, which closes any terminals open in the app.");
    expect(words(html)).not.toContain("Restart to apply");
  });

  it("calls the restart when it is pressed", () => {
    const onRestart = vi.fn();
    const [button] = find(RestartRow({ onRestart }), "button");
    (button.props.onClick as () => void)();
    expect(onRestart).toHaveBeenCalledTimes(1);
  });
});

describe("with the API the app runs", () => {
  it("draws the sign-in it is given while signed out or signing in, and says nothing else", () => {
    for (const signIn of [SIGNED_OUT, { kind: "signing_in" } as SignInState]) {
      const html = draw({ signIn });
      expect(html, signIn.kind).toContain('data-testid="the-form"');
      expect(html, signIn.kind).not.toContain("signin-noapi");
      expect(words(html), signIn.kind).toBe("");
    }
  });

  it("draws nothing of the sign-in while the session is still being read", () => {
    expect(draw({ signIn: { kind: "loading" } })).toBe("");
  });

  it("says plainly that this computer cannot keep a session, and offers no form that could not work", () => {
    const html = draw({ signIn: { kind: "no_keychain" } });
    expect(words(html)).toBe("Not signed in This computer cannot keep a session yet: only the macOS app uses the keychain so far.");
    expect(html).not.toContain("the-form");
  });

  it("says why it is signed out when the API ended the session, a sign-out went unheard, or the keychain kept nothing", () => {
    expect(words(draw({ signIn: { kind: "signed_out", ended: "expired" } }))).toBe("The API ended the session. Sign in again.");
    expect(words(draw({ signIn: SIGNED_OUT, notTold: true }))).toBe("Signed out on this computer. The API could not be told, so the session ends by itself later.");
    expect(words(draw({ signIn: { kind: "signed_out", failure: "keychain" } }))).toBe("The keychain did not keep the session.");
    // the form is still there to sign in again
    expect(draw({ signIn: { kind: "signed_out", ended: "expired" } })).toContain("the-form");
  });

  it("names who is signed in, by email in words, with Sign out and no form", () => {
    const html = draw({ signIn: SIGNED_IN });
    expect(words(html)).toBe("Signed in by email Sign out");
    expect(html).toMatch(/data-testid="dev-sign-out"[^>]*>Sign out</);
    expect(html).not.toContain("the-form");
    // the mounted polite live region is empty unless a sign-in just landed on this screen
    expect(html).toMatch(/role="status"[^>]*aria-live="polite"[^>]*data-testid="signin-live"><\/span>/);
    expect(draw({ signIn: SIGNED_IN, announced: true })).toMatch(/data-testid="signin-live">Signed in<\/span>/);
    // an Apple sign-in shows its tenant as it always did
    expect(words(draw({ signIn: { kind: "signed_in", tenant: "apple:owner-1", signedInAt: 0 } }))).toContain("Signed in as apple:owner-1");
  });

  it("signs out when Sign out is pressed", () => {
    const onSignOut = vi.fn();
    const [button] = find(SignedInRow({ tenant: SIGNED_IN.kind === "signed_in" ? SIGNED_IN.tenant : "", onSignOut }), "button");
    (button.props.onClick as () => void)();
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("offers the restart as well when the saved choice is not the one running", () => {
    const html = draw({ signIn: SIGNED_OUT, restart: true });
    expect(html).toContain("the-form");
    expect(html).toContain('data-testid="dev-restart"');
  });
});

describe("the words for a signed-out state", () => {
  it("are the API's ending, then an unheard sign-out, then the keychain's failure, and none when there is nothing to say", () => {
    expect(signedOutNotice({ kind: "signed_out", ended: "expired", failure: "keychain" }, true)).toBe("dev.ended");
    expect(signedOutNotice({ kind: "signed_out", failure: "keychain" }, true)).toBe("dev.notTold");
    expect(signedOutNotice({ kind: "signed_out", failure: "keychain" }, false)).toBe("dev.fail.keychain");
    expect(signedOutNotice(SIGNED_OUT, false)).toBeNull();
    expect(signedOutNotice({ kind: "signed_out", failure: "offline" }, false)).toBeNull();
  });

  it("name an email sign-in in words, as the tenant says nothing to a person, and an Apple one by its tenant", () => {
    expect(signedInTitle("email:3f2a91")).toBe("Signed in by email");
    expect(signedInTitle("apple:owner-1")).toBe("Signed in as apple:owner-1");
  });
});

describe("Practice and Connected in an owner's words", () => {
  const line = (id: string, html: string) => rowsOf(html).find((r) => r.includes(`data-testid="${id}"`)) ?? "";

  it("says what each means for a person in one line, under its name", () => {
    const html = renderToString(<RuntimeWords />);
    expect(words(line("signin-practice", html))).toBe("Practice A sample workspace to try the app on this computer. Nothing in it reaches anyone real.");
    expect(words(line("signin-connected", html))).toBe(
      "Connected Your real account, or your business's. What your team does shows here, and nothing is sent, posted or paid until you approve it.",
    );
  });

  it("marks the one the app runs, and neither when told of none", () => {
    const practice = renderToString(<RuntimeWords on="practice" />);
    expect(line("signin-practice", practice)).toContain('data-testid="signin-on">On now<');
    expect(line("signin-connected", practice)).not.toContain("signin-on");
    const connected = renderToString(<RuntimeWords on="connected" />);
    expect(line("signin-connected", connected)).toContain('data-testid="signin-on">On now<');
    expect(line("signin-practice", connected)).not.toContain("signin-on");
    expect(renderToString(<RuntimeWords />)).not.toContain("signin-on");
  });

  it("is in the dictionary of every language the app has, written in that language", () => {
    const keys = [
      "signin.practice",
      "signin.connected",
      "signin.group",
      "signin.on",
      "signin.noApi",
      "signin.announced",
      "signin.signOut.title",
      "signin.signOut.body",
      "signin.signOut.builds",
      "signin.signOut.stay",
      "signin.signOut.signingOut",
      "onb.welcome.stays",
      "onb.welcome.noApi",
    ] as const;
    for (const l of LANGS) {
      for (const k of keys) {
        expect(DICT[l][k], `${l} ${k}`).toBeTruthy();
        // English standing in for a language that has its own words would read as a mistake to its owner
        if (l !== "en") expect(DICT[l][k], `${l} ${k}`).not.toBe(DICT.en[k]);
      }
    }
  });

  it("says where Practice is chosen when the API has email sign-in off, in every language: Welcome has no Practice card then, and General no switch", () => {
    for (const l of LANGS) {
      const said = DICT[l]["dev.mail.fail.not_configured"];
      expect(said, `${l} names the page that has the choice`).toContain(DICT[l]["set.developer"]);
      expect(said, `${l} names Practice as that page does`).toContain(DICT[l]["dev.practice"]);
    }
  });

  it("speaks the app's language in Settings › General's group", () => {
    for (const l of LANGS) {
      setLang(l);
      const text = words(renderToString(<SignInGroup />));
      for (const k of ["signin.group", "signin.practice", "signin.connected", "signin.on", "signin.noApi", "dev.practice", "dev.connected"] as const) {
        expect(text, `${l} ${k}`).toContain(words(DICT[l][k]));
      }
      if (l !== "en") expect(text, l).not.toContain("A sample workspace");
    }
  });
});

describe("Settings › General's group", () => {
  it("names the group Sign in, says Practice and Connected, marks Practice as on now, and says there is no API to sign in to", () => {
    const html = renderToString(<SignInGroup />);
    expect(html).toMatch(/<div class="st-gh">Sign in<\/div><div class="st-grp" data-testid="set-signin">/);
    const rows = rowsOf(html);
    expect(rows.map((r) => /data-testid="([a-z-]+)"/.exec(r)?.[1])).toEqual(["signin-practice", "signin-connected", "signin-noapi"]);
    expect(rows[0]).toContain("signin-on");
    expect(rows[1]).not.toContain("signin-on");
    expect(words(rows[2])).toContain("go to the Developer page and choose Connected");
    // not Developer's pretend sign-in: an owner who "signed in" there would sign in to nothing
    expect(html).not.toContain('data-testid="dev-email"');
    expect(words(html)).not.toContain("pretend code");
  });

  it("marks Connected as on now when the app runs a Connected API, and neither for the e2e suite's own runtime", () => {
    run.kind = "http";
    run.origin = ORIGIN;
    run.session = SIGNED_OUT;
    const connected = rowsOf(renderToString(<SignInGroup />));
    expect(connected[0]).not.toContain("signin-on");
    expect(connected[1]).toContain("signin-on");
    run.kind = "websocket";
    expect(renderToString(<SignInGroup />)).not.toContain("signin-on");
  });

  it("is found by the search over Settings for what it says, on General and on Developer", () => {
    forgetIndex();
    for (const query of ["sample workspace", "your real account"]) {
      const found = searchSettings(query);
      expect(found.pages, query).toContain("general");
      expect(found.pages, query).toContain("developer");
    }
  });
});

describe("the one sign-in", () => {
  it("is the same SignInPanel component on the first run's Welcome and in Settings › General, each with its own no-API words", () => {
    const onWelcome = find(Welcome({ lang: "en", connected: false, onEvent: noop, onLang: noop }), SignInPanel);
    const inGeneral = find(SignInGroup(), SignInPanel);
    expect(onWelcome).toHaveLength(1);
    expect(inGeneral).toHaveLength(1);
    expect(onWelcome[0].type).toBe(inGeneral[0].type);
    expect(onWelcome[0].props.noApi).toBe("onb.welcome.noApi");
    expect(inGeneral[0].props.noApi).toBe("signin.noApi");
    // also where the app runs a Connected API, and Practice is not offered
    expect(find(Welcome({ lang: "en", connected: true, onEvent: noop, onLang: noop }), SignInPanel)[0].type).toBe(SignInPanel);
  });

  it("draws the very form Settings › Developer draws, on Welcome and in General, once the app runs a Connected API", () => {
    run.kind = "http";
    run.origin = ORIGIN;
    run.session = SIGNED_OUT;
    const developer = renderToString(<EmailSignIn origin={ORIGIN} held={false} />);
    expect(form(developer)).toBeDefined();
    expect(form(welcome(true))).toBe(form(developer));
    expect(form(renderToString(<SignInGroup />))).toBe(form(developer));
    // a real flow, not Practice's pretend one
    expect(form(developer)).not.toContain("pretend");
    expect(words(welcome(true))).not.toContain("Practice: nothing is sent");
  });

  it("draws the same signed-in row Settings › Developer draws, on Welcome and in General", () => {
    run.kind = "http";
    run.origin = ORIGIN;
    run.session = SIGNED_IN;
    const row = renderToString(<SignedInRow tenant="email:3f2a91" onSignOut={noop} />);
    expect(row).toContain("Signed in by email");
    const developer = renderToString(
      <DeveloperView
        saved={{ mode: "connected", origin: ORIGIN }}
        restart={false}
        mode="connected"
        originText={ORIGIN}
        originError={null}
        signIn={SIGNED_IN}
        notTold={false}
        token=""
        nonce=""
        onMode={noop}
        onOriginText={noop}
        onSave={noop}
        onRestart={noop}
        onToken={noop}
        onNonce={noop}
        onSignIn={noop}
        onSignOut={noop}
      />,
    );
    expect(developer).toContain(row);
    expect(welcome(true)).toContain(row);
    expect(renderToString(<SignInGroup />)).toContain(row);
    // and no form once signed in
    expect(form(welcome(true))).toBeUndefined();
  });
});

describe("on the app's store", () => {
  // Settings loads every one of its pages' modules, which takes a few seconds on a cold run.
  it("puts the group in General between Your workspace and the account, leaves the pretend sign-in to Developer, and keeps Welcome's Practice card", { timeout: 30_000 }, async () => {
    const { getStore } = await import("../state/store");
    const { default: Settings } = await import("./Settings.slot");
    await getStore().actions.init();
    const general = renderToString(<Settings page="general" onClose={noop} />);
    const at = (html: string, id: string) => html.indexOf(`data-testid="${id}"`);
    expect(at(general, "set-shop")).toBeGreaterThan(-1);
    expect(at(general, "set-signin")).toBeGreaterThan(at(general, "set-shop"));
    expect(at(general, "account-group")).toBeGreaterThan(at(general, "set-signin"));
    expect(general).not.toContain('data-testid="dev-email"');
    // Settings › Developer keeps it, in Practice as a pretend flow to try the screens
    expect(renderToString(<Settings page="developer" onClose={noop} />)).toContain('data-testid="dev-email"');
    // the store's own setup asks the app what it runs: Practice is a way in until a Connected API runs
    const first = renderToString(<Onboarding />);
    expect(first).toContain('data-testid="frun-way-practice"');
    run.origin = ORIGIN;
    run.session = SIGNED_OUT;
    const connected = renderToString(<Onboarding />);
    expect(connected).not.toContain('data-testid="frun-way-practice"');
    expect(connected).toContain('data-testid="dev-email"');
  });
});

describe("the restart row's wording after a sign-out", () => {
  it("keeps offering to open the workspace only while signed in", () => {
    expect(keepsOpens(true, "signed_in")).toBe(true);
    expect(keepsOpens(true, "signed_out")).toBe(false);
    expect(keepsOpens(true, "signing_in")).toBe(false);
    expect(keepsOpens(true, undefined)).toBe(false);
    expect(keepsOpens(false, "signed_in")).toBe(false);
  });

  it("draws nothing for SignOutConfirm while closed (open={false})", () => {
    expect(renderToString(<SignOutConfirm open={false} buildsOnThisMac={false} onStay={noop} onSignOut={noop} />)).toBe("");
  });
});
