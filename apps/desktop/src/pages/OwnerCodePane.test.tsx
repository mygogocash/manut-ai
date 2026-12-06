// The link code section on Settings › People (OwnerCodePane.tsx) drawn with react-dom/server in each state: asking, showing, ended and
// failed. What it must hold to, each with a test that fails without it: the code is drawn only while its time has not come (even when
// the flow's own end has not reached the screen yet), only as the text of one element and in no attribute, never as a link and never
// with a Copy button, and not at all once it ended; the section says why a person signed in by email sees no shop; and every line is
// in each language. The view uses no hooks, so a test calls it as a plain function to read the handlers a string render leaves out.
//
// The code is made up, in the API's alphabet (Crockford base 32), and names nobody's account.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang, t } from "../i18n";
import { OWNER_CODE_LIFE_MS } from "../runtime/ownerCode";
import { OwnerCodeView, type OwnerCodeViewProps } from "./OwnerCodePane";
import type { OwnerCodeState } from "./ownerCode";
import { withoutTags } from "../withoutTags";

const NOW = Date.UTC(2026, 11, 3, 3, 0, 0);
const MIN = 60_000;
const LIFE = OWNER_CODE_LIFE_MS;
const CODE = "K7M2-9QXA";
const SHOWING: OwnerCodeState = { kind: "showing", code: CODE, endsAt: NOW + LIFE };

const props = (over: Partial<OwnerCodeViewProps> = {}): OwnerCodeViewProps => ({
  state: { kind: "idle" },
  now: NOW,
  why: false,
  more: false,
  practice: false,
  onAsk: () => {},
  onDone: () => {},
  ...over,
});
const words = (html: string) =>
  withoutTags(html)
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const view = (p: OwnerCodeViewProps) => renderToString(<OwnerCodeView {...p} />);

/** Every element the view draws. */
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byTestId = (p: OwnerCodeViewProps, id: string) => drawn(OwnerCodeView(p)).filter((e) => e.props["data-testid"] === id);
const stateOf = (p: OwnerCodeViewProps) => byTestId(p, "people-code")[0]!.props["data-state"];
/** Presses the button with this test id, as a click would. */
const press = (p: OwnerCodeViewProps, id: string) => (byTestId(p, id)[0]!.props.onClick as () => void)();

beforeEach(() => setLang("en"));
afterEach(() => {
  setLang("en");
  vi.restoreAllMocks();
});

describe("the section before a code is asked for", () => {
  it("says what the code is for and offers to get one, with no code on it", () => {
    const p = props();
    const html = words(view(p));
    expect(html).toContain("Link a workspace to your account");
    expect(html).toContain(t("linkcode.lead"));
    expect(html).toContain("Get a code");
    expect(html).not.toMatch(/\b[0-9A-Z]{4}-[0-9A-Z]{4}\b/);
    expect(stateOf(p)).toBe("idle");
    expect(byTestId(p, "people-code-value")).toEqual([]);
    expect(byTestId(p, "people-code-why")).toEqual([]);
    expect(byTestId(p, "people-code-practice")).toEqual([]);
  });

  it("speaks of another workspace when the person is in a workspace already", () => {
    expect(words(view(props({ more: true })))).toContain(t("linkcode.leadMore"));
    expect(words(view(props({ more: true })))).not.toContain(t("linkcode.lead"));
  });

  it("tells a person who signed in by email, and is in no shop, why they see none, before it offers the code", () => {
    const html = words(view(props({ why: true })));
    expect(html).toContain(t("linkcode.whyEmail"));
    expect(html.indexOf(t("linkcode.whyEmail"))).toBeLessThan(html.indexOf(t("linkcode.lead")));
    expect(html.indexOf(t("linkcode.lead"))).toBeLessThan(html.indexOf("Get a code"));
    expect(byTestId(props({ why: true }), "people-code-why")).toHaveLength(1);
  });

  it("says plainly in Practice that the code is pretend and links nothing", () => {
    expect(words(view(props({ practice: true })))).toContain("Practice: this code is pretend. It links nothing, and nothing is sent.");
  });

  it("asks for the code on the button and says it is getting it while the answer is on its way", () => {
    const p = props();
    const onAsk = vi.fn();
    press(props({ onAsk }), "people-code-ask");
    expect(onAsk).toHaveBeenCalledTimes(1);
    const asking = props({ state: { kind: "asking" } });
    expect(words(view(asking))).toContain("Getting your code…");
    // one request at a time: the button does not take a second press
    expect(byTestId(asking, "people-code-ask")[0]!.props.disabled).toBe(true);
    expect(byTestId(p, "people-code-ask")[0]!.props.disabled).toBe(false);
    expect(stateOf(asking)).toBe("asking");
  });
});

describe("the code on the screen", () => {
  it("draws the eight characters, when it ends, how long is left and the one way to send it, in a section that says it is showing", () => {
    const p = props({ state: SHOWING });
    const html = words(view(p));
    expect(html).toContain("Your code K7M2-9QXA");
    expect(html).toMatch(/It works once, and it ends at \d{2}:\d{2}\./);
    expect(html).toContain("15 minutes left");
    expect(html).toContain("Send it in your own LINE chat with Manut AI, or read it out on a call with them. Don't send it anywhere else.");
    expect(html).toContain("Get a new code");
    expect(html).toContain("Done");
    expect(stateOf(p)).toBe("showing");
    expect(byTestId(p, "people-code-value").map((e) => e.props.children)).toEqual([CODE]);
    // the lead and the first button are not drawn beside a code that is showing
    expect(byTestId(p, "people-code-lead")).toEqual([]);
    expect(byTestId(p, "people-code-ask")).toEqual([]);
  });

  it("draws the code once, as the text of its own element, and in no attribute", () => {
    const html = view(props({ state: SHOWING, practice: true, why: true }));
    expect(html.split(CODE)).toHaveLength(2);
    expect(html).toMatch(/<code[^>]*>K7M2-9QXA<\/code>/);
    // not in an address, a label, a title or any data attribute: nothing a browser, a screen reader's list of links or a tool that
    // reads the page's attributes would show or send on
    expect(html).not.toMatch(/="[^"]*(K7M|9QXA)[^"]*"/i);
    for (const e of drawn(OwnerCodeView(props({ state: SHOWING })))) {
      for (const [name, value] of Object.entries(e.props)) {
        if (name === "children") continue;
        expect(String(value), `${String(e.type)} ${name}`).not.toMatch(/K7M|9QXA/i);
      }
    }
  });

  it("is never a link and has no Copy button, so the code never leaves the screen by a click and never waits on the clipboard", () => {
    const p = props({ state: SHOWING });
    const html = view(p);
    expect(html).not.toMatch(/<a[\s>]/);
    expect(html).not.toMatch(/href=|src=|<input|<textarea|<form/);
    expect(words(html)).not.toMatch(/copy/i);
    const buttons = drawn(OwnerCodeView(p)).filter((e) => e.type === "button");
    expect(buttons.map((b) => b.props["data-testid"])).toEqual(["people-code-again", "people-code-done"]);
  });

  it("asks again on Get a new code and puts the code away on Done", () => {
    const onAsk = vi.fn();
    const onDone = vi.fn();
    const p = props({ state: SHOWING, onAsk, onDone });
    press(p, "people-code-again");
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    press(p, "people-code-done");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("counts the time left down as the clock moves, and never rounds a whole minute away", () => {
    const left = (now: number) => words(view(props({ state: SHOWING, now })));
    expect(left(NOW)).toContain("15 minutes left");
    expect(left(NOW + MIN)).toContain("14 minutes left");
    expect(left(NOW + 13 * MIN)).toContain("2 minutes left");
    expect(left(NOW + 14 * MIN)).toContain("Less than a minute left");
    expect(left(NOW + 14 * MIN + 30_000)).toContain("Less than a minute left");
  });
});

describe("what drawing the code says outside the page", () => {
  it("writes nothing to the console in any state", () => {
    const logs = (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    for (const state of [{ kind: "idle" }, { kind: "asking" }, SHOWING, { kind: "ended" }, { kind: "failed", code: "unavailable", message: "" }] as const) {
      view(props({ state }));
      drawn(OwnerCodeView(props({ state })));
    }
    expect(JSON.stringify(logs.flatMap((l) => l.mock.calls))).not.toMatch(/K7M|9QXA/);
  });
});

describe("the code once its time has come", () => {
  it("is not drawn, though the flow still holds it for a moment: a code whose end has come is never shown", () => {
    for (const now of [NOW + LIFE, NOW + LIFE + 1, NOW + LIFE + 10 * MIN]) {
      const p = props({ state: SHOWING, now });
      const html = view(p);
      expect(html, String(now - NOW)).not.toMatch(/K7M|9QXA/i);
      expect(byTestId(p, "people-code-value"), String(now - NOW)).toEqual([]);
      expect(stateOf(p), String(now - NOW)).toBe("ended");
      expect(words(html)).toContain("That code has ended. Get a new one if you still need to link your workspace.");
    }
  });

  it("still shows it up to the last moment before its end", () => {
    const p = props({ state: SHOWING, now: NOW + LIFE - 1 });
    expect(view(p)).toContain(CODE);
    expect(stateOf(p)).toBe("showing");
  });

  it("says it ended, with no code, and offers a new one", () => {
    const p = props({ state: { kind: "ended" } });
    const html = view(p);
    expect(html).not.toMatch(/K7M|9QXA/i);
    expect(stateOf(p)).toBe("ended");
    expect(byTestId(p, "people-code-ended")[0]!.props.role).toBe("status");
    expect(byTestId(p, "people-code-lead")).toEqual([]);
    expect(words(html)).toContain("Get a new code");
    expect(byTestId(p, "people-code-ask")).toHaveLength(1);
  });
});

describe("when the code could not be made", () => {
  it("says so in plain words by the refusal's code, as an alert, and offers to try again", () => {
    for (const [code, message, expected] of [
      ["unavailable", "", t("linkcode.fail.unavailable")],
      ["offline", "", t("rt.offline")],
      ["signed_out", "", t("rt.signedOut")],
      ["something_new", "The runtime's own words.", "The runtime's own words."],
      ["internal", "", t("linkcode.failed")],
    ] as const) {
      const p = props({ state: { kind: "failed", code, message } });
      const alert = byTestId(p, "people-code-error");
      expect(alert, code).toHaveLength(1);
      expect(alert[0]!.props.role, code).toBe("alert");
      expect(alert[0]!.props["data-code"], code).toBe(code);
      expect(words(view(p)), code).toContain(expected);
      expect(byTestId(p, "people-code-ask"), code).toHaveLength(1);
      expect(byTestId(p, "people-code-value"), code).toEqual([]);
    }
  });
});

describe("in every language", () => {
  it("draws every state with no key missing and no slot left open, the code as it is, and the product's name in what is said of who gets it", () => {
    const states: OwnerCodeViewProps[] = [
      props(),
      props({ more: true }),
      props({ why: true }),
      props({ practice: true }),
      props({ state: { kind: "asking" } }),
      props({ state: SHOWING }),
      props({ state: SHOWING, now: NOW + 14 * MIN + 30_000, practice: true }),
      props({ state: { kind: "ended" } }),
      props({ state: { kind: "failed", code: "unavailable", message: "" } }),
      props({ state: { kind: "failed", code: "offline", message: "" } }),
    ];
    for (const lang of LANGS) {
      setLang(lang);
      for (const [n, p] of states.entries()) {
        const html = words(view(p));
        expect(html, `${lang} state ${n}`).not.toMatch(/\{\w+\}|undefined|\[object/);
        expect(html, `${lang} state ${n}`).toContain(DICT[lang]["linkcode.title"]);
      }
      expect(words(view(props({ state: SHOWING }))), lang).toContain(CODE);
      for (const key of ["linkcode.lead", "linkcode.leadMore", "linkcode.send"] as const) expect(t(key), `${lang} ${key}`).toContain("Manut AI");
    }
  });

  it("holds the same lines in every language, with the code's own slots in the same places", () => {
    const keys = Object.keys(DICT.en).filter((k) => k.startsWith("linkcode."));
    expect(keys).toHaveLength(17);
    const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const lang of LANGS) {
      for (const k of keys) {
        const text = DICT[lang][k as keyof (typeof DICT)["en"]];
        expect(text.trim(), `${lang} ${k}`).not.toBe("");
        expect(slots(text), `${lang} ${k}`).toBe(slots(DICT.en[k as keyof (typeof DICT)["en"]]));
      }
    }
  });
});
