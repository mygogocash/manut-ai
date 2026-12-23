// Settings › Shop › Permission (consent.ts, ConsentPane.tsx): the page drawn with react-dom/server in each state, the approval link's
// own words on it, the switch that gives at once and asks before it takes back, the one question and its one sentence, and the
// steps run over the connected runtime and its stand-in for the API, so a change goes out as exactly `{ enabled }` to the shop it
// was read for. Nothing of it is offered for a shop the person only helps at. The views use no hooks, so a test calls them as plain
// functions to read the handlers a string render leaves out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang, t } from "../i18n";
import type { CloudConsent } from "../runtime/consent";
import { ShopCache } from "../runtime/http/cache";
import { CONSENT_PATH } from "../runtime/http/consent";
import { HttpHost } from "../runtime/http/host";
import { HttpRuntime } from "../runtime/http/index";
import { ApiSession } from "../runtime/http/session";
import { fakeApi, iso, memoryCacheStore, memoryVault, ORIGIN, serveShops, SHOP_A, SHOP_B, shopToken, storedSession, T0, useMicrotaskCrypto, type FakeAnswer } from "../runtime/http/testkit";
import { CONSENT_START, ConsentOrder, consentReduce, consentSet, REPLY_WRITER, refusalText, settled, stateLine, switched, type ConsentAction, type ConsentCalls, type ConsentUi } from "./consent";
import { ConsentView, consentOffered, type ConsentProps } from "./ConsentPane";
import { LOADING } from "./load";
import { withoutTags } from "../withoutTags";

/** Thursday 3 December 2026, 10:00 on this computer's clock. */
const NOW = new Date(2026, 11, 3, 10, 0).getTime();
const at = (month: number, day: number, hour = 0) => new Date(2026, month - 1, day, hour).getTime() / 1000;
const SHOP = "pilot:northlight";
const given: CloudConsent = { shop: SHOP, cloudWork: true, at: at(11, 24, 9) };
const takenBack: CloudConsent = { shop: SHOP, cloudWork: false, at: at(12, 1, 9) };
const never: CloudConsent = { shop: SHOP, cloudWork: false, at: null };

const props = (over: Partial<ConsentProps> = {}): ConsentProps => ({
  state: { kind: "ready", value: given },
  ui: CONSENT_START,
  nowMs: NOW,
  shop: "Northlight Studio",
  dispatch: () => {},
  onSwitch: () => {},
  onTakeBack: () => {},
  onRetry: () => {},
  ...over,
});
const words = (html: string) =>
  withoutTags(html)
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const view = (p: ConsentProps) => renderToString(<ConsentView p={p} />);

/** Every element a view draws, with its own components expanded. */
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byTestId = (p: ConsentProps, id: string) => drawn(ConsentView({ p })).filter((e) => e.props["data-testid"] === id);
const ui = (...actions: ConsentAction[]): ConsentUi => actions.reduce(consentReduce, CONSENT_START);

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

describe("the approval link's words", () => {
  it("are the link's own, word for word, in every language until the owner has them translated", () => {
    // apps/web/src/approve/strings.ts, as the owner decided on 3 Dec 2026
    expect(t("consent.title", { shop: "Northlight Studio" })).toBe("Allow Manut AI to send messages for Northlight Studio on LINE");
    expect(t("consent.intro", { member: REPLY_WRITER, shop: "Northlight Studio" })).toBe(
      "Nam writes replies to Northlight Studio's customers. Before the first one goes out, Manut AI needs your permission to send messages from your LINE account.",
    );
    expect(t("consent.pointApproved", { shop: "Northlight Studio" })).toBe("Only replies you approve are sent, from Northlight Studio's LINE account.");
    expect(t("consent.pointOnce")).toBe("You give this permission once.");
    expect(t("consent.allowing")).toBe("Allowing");
    expect(t("consent.notNow")).toBe("Not now");
    const linkWords = ["consent.title", "consent.intro", "consent.pointApproved", "consent.pointOnce", "consent.allowing", "consent.notNow", "consent.takeBack", "consent.takeBackEffect"] as const;
    for (const l of LANGS) for (const k of linkWords) expect(DICT[l][k], `${l} ${k}`).toBe(DICT.en[k]);
  });

  it("leave out what is true only of a link: that it shows one reply, ends after 24 hours, and is taken back by telling the team", () => {
    const html = words(view(props()));
    expect(html).not.toContain("24 hours");
    expect(html).not.toContain("tell the Manut AI team");
    expect(html).not.toContain("send this reply");
  });

  it("has one sentence the link does not have, for taking it back, which says what stops and what still arrives", () => {
    expect(t("consent.takeBackEffect", { shop: "Northlight Studio" })).toBe(
      "If you take it back, Manut AI stops working for Northlight Studio in the cloud: nothing new starts, work already under way stops at its next step, replies waiting for you cannot be sent until you allow it again, and a reply already being sent still arrives.",
    );
  });
});

describe("how the consent is said", () => {
  it("says when it was given or taken back, or that it never was", () => {
    expect(stateLine(given, NOW)).toBe("Allowed on 24 November.");
    expect(stateLine(takenBack, NOW)).toBe("Taken back on 1 December.");
    expect(stateLine(never, NOW)).toBe("Not allowed yet.");
  });

  it("words the refusals no second try changes, offers no Try again for them, and says any other in the runtime's words", () => {
    expect(refusalText("owner_only", "x")).toBe(t("consent.err.ownerOnly"));
    expect(refusalText("no_shop", "x")).toBe(t("consent.err.noShop"));
    expect(refusalText("not_found", "x")).toBe(t("rt.notFound"));
    expect(refusalText("offline", t("rt.offline"))).toBe(t("rt.offline"));
    expect(["owner_only", "no_shop", "not_found"].every(settled)).toBe(true);
    expect(["offline", "signed_out", "unavailable", "internal"].some(settled)).toBe(false);
  });
});

describe("the switch and the question", () => {
  it("gives the consent at once when switched on, and asks first when switched off", () => {
    expect(switched(CONSENT_START, true)).toBe("give");
    expect(switched(CONSENT_START, false)).toBe("ask");
  });

  it("does nothing while a change is on its way or the question is open, so the owner cannot change it twice", () => {
    expect(switched(ui({ type: "begin", giving: true }), false)).toBeNull();
    expect(switched(ui({ type: "ask" }), true)).toBeNull();
    expect(switched(ui({ type: "ask" }), false)).toBeNull();
  });

  it("keeps the question open over a refusal, closes it on Not now and when done, and not while a change is on its way", () => {
    expect(ui({ type: "ask" })).toEqual({ asking: true, busy: false, giving: false, error: null });
    expect(ui({ type: "ask" }, { type: "cancel" })).toEqual(CONSENT_START);
    expect(ui({ type: "ask" }, { type: "begin", giving: false }, { type: "cancel" })).toMatchObject({ asking: true, busy: true });
    expect(ui({ type: "ask" }, { type: "begin", giving: false }, { type: "failed", message: "No." })).toEqual({ asking: true, busy: false, giving: false, error: "No." });
    expect(ui({ type: "ask" }, { type: "begin", giving: false }, { type: "done" })).toEqual(CONSENT_START);
    expect(ui({ type: "begin", giving: true }, { type: "ask" })).toMatchObject({ asking: false, busy: true });
    expect(ui({ type: "ask" }, { type: "reset" })).toEqual(CONSENT_START);
  });
});

describe("the page, drawn", () => {
  it("shows the switch on with when it was given, the link's title as its name, and the link's words", () => {
    const html = view(props());
    expect(words(html)).toContain(t("consent.nav"));
    expect(words(html)).toContain("Allow Manut AI to send messages for Northlight Studio on LINE");
    expect(words(html)).toContain("Nam writes replies to Northlight Studio's customers.");
    expect(words(html)).toContain("Only replies you approve are sent, from Northlight Studio's LINE account.");
    expect(words(html)).toContain("Allowed on 24 November.");
    const [sw] = byTestId(props(), "consent-switch");
    expect(sw?.props).toMatchObject({ role: "switch", "aria-checked": true, "aria-label": "Allow Manut AI to send messages for Northlight Studio on LINE" });
    expect(byTestId(props(), "consent-question")).toEqual([]);
  });

  it("shows the switch off when it was taken back or never given", () => {
    for (const [c, line] of [[takenBack, "Taken back on 1 December."], [never, "Not allowed yet."]] as const) {
      const p = props({ state: { kind: "ready", value: c } });
      expect(byTestId(p, "consent-switch")[0]?.props["aria-checked"]).toBe(false);
      expect(words(view(p))).toContain(line);
    }
  });

  it("hands the switch's press to the page, and the question's two answers to theirs", () => {
    const presses: boolean[] = [];
    const answers: string[] = [];
    const p = props({ ui: ui({ type: "ask" }), onSwitch: (on) => presses.push(on), onTakeBack: () => answers.push("take back"), dispatch: (a) => answers.push(a.type) });
    (byTestId(props({ onSwitch: (on) => presses.push(on) }), "consent-switch")[0]!.props.onClick as (e: { stopPropagation(): void }) => void)({ stopPropagation: () => {} });
    expect(presses).toEqual([false]);
    (byTestId(p, "consent-take-back")[0]!.props.onClick as () => void)();
    (byTestId(p, "consent-keep")[0]!.props.onClick as () => void)();
    expect(answers).toEqual(["take back", "cancel"]);
  });

  it("asks before taking it back in the one sentence, with Take it back and Not now, the focus on Not now, and the switch held", () => {
    const p = props({ ui: ui({ type: "ask" }) });
    const html = view(p);
    expect(words(html)).toContain(t("consent.takeBackEffect", { shop: "Northlight Studio" }));
    const [yes] = byTestId(p, "consent-take-back");
    const [keep] = byTestId(p, "consent-keep");
    expect(words(renderToString(yes!))).toBe("Take it back");
    expect(words(renderToString(keep!))).toBe("Not now");
    expect(keep!.props.autoFocus).toBe(true);
    expect(byTestId(p, "consent-switch")[0]?.props.disabled).toBe(true);
    expect(byTestId(p, "consent-question")[0]?.props.role).toBe("dialog");
  });

  it("says Allowing while the consent is being given, holds the question's buttons while it is being taken back, and says a refusal", () => {
    expect(words(view(props({ state: { kind: "ready", value: never }, ui: ui({ type: "begin", giving: true }) })))).toContain("Allowing");
    const going = props({ ui: ui({ type: "ask" }, { type: "begin", giving: false }) });
    expect(byTestId(going, "consent-take-back")[0]?.props.disabled).toBe(true);
    expect(byTestId(going, "consent-keep")[0]?.props.disabled).toBe(true);
    expect(words(view(props({ ui: ui({ type: "ask" }, { type: "failed", message: t("rt.offline") }) })))).toContain(t("rt.offline"));
  });

  it("says it is being read, and why it could not be, with Try again only where a second try can change it", () => {
    expect(byTestId(props({ state: LOADING }), "consent-loading")).toHaveLength(1);
    expect(byTestId(props({ state: LOADING }), "consent-switch")).toEqual([]);
    const off = props({ state: { kind: "unavailable", code: "offline", message: t("rt.offline") } });
    expect(words(view(off))).toContain(t("rt.offline"));
    expect(byTestId(off, "consent-retry")).toHaveLength(1);
    const helper = props({ state: { kind: "unavailable", code: "owner_only", message: "x" } });
    expect(words(view(helper))).toContain(t("consent.err.ownerOnly"));
    expect(byTestId(helper, "consent-retry")).toEqual([]);
    expect(byTestId(helper, "consent-switch")).toEqual([]);
  });

  it("shows no switch when a change may have been made but could not be checked, says so, and offers Try again", () => {
    const unknown = props({ state: { kind: "unavailable", code: "unavailable", message: t("consent.err.unknown") } });
    expect(words(view(unknown))).toContain(t("consent.err.unknown"));
    expect(byTestId(unknown, "consent-retry")).toHaveLength(1);
    expect(byTestId(unknown, "consent-switch")).toEqual([]);
  });

  it("draws every state in every language with no key missing and no slot left open", () => {
    const states = [props(), props({ ui: ui({ type: "ask" }) }), props({ state: LOADING }), props({ state: { kind: "ready", value: never }, ui: ui({ type: "begin", giving: true }) })];
    for (const l of LANGS) {
      setLang(l);
      for (const p of states) {
        const html = words(view(p));
        expect(html, l).not.toMatch(/\{\w+\}|consent\.\w+/);
      }
    }
  });
});

describe("who is offered the page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is the shop's owner alone: not a helper, not a person in no shop, and not on the loopback bridge the Playwright suite uses", () => {
    expect(consentOffered({ role: "owner" })).toBe(true);
    expect(consentOffered({ role: "helper" })).toBe(false);
    expect(consentOffered(null)).toBe(false);
    vi.stubGlobal("window", { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:1/?token=e2e" });
    expect(consentOffered({ role: "owner" })).toBe(false);
  });
});

describe("answers that arrive late", () => {
  /** An answer on its way, which the test lets arrive when it chooses. */
  function onItsWay<T>() {
    let arrive: (value: T) => void = () => {};
    const promise = new Promise<T>((resolve) => (arrive = resolve));
    return { promise, arrive: (value: T) => arrive(value) };
  }

  it("leaves out the older of two quiet reads when it answers last, so the newer one stays", async () => {
    const order = new ConsentOrder();
    const older = onItsWay<CloudConsent>();
    const newer = onItsWay<CloudConsent>();
    const first = order.read(() => older.promise);
    const second = order.read(() => newer.promise);
    newer.arrive(takenBack);
    older.arrive(given);
    expect(await second).toEqual(takenBack);
    expect(await first).toBeNull();
  });

  it("leaves out a read that began before a change and answers after it, and keeps the change's answer", async () => {
    const order = new ConsentOrder();
    const reading = onItsWay<CloudConsent>();
    const changing = onItsWay<CloudConsent>();
    const read = order.read(() => reading.promise);
    const change = order.change(() => changing.promise);
    changing.arrive(given);
    reading.arrive(never);
    expect(await change).toEqual(given);
    expect(await read).toBeNull();
  });

  it("leaves out a change's answer once the page read the shop afresh, as when the owner switched shops and back meanwhile", async () => {
    const order = new ConsentOrder();
    const changing = onItsWay<CloudConsent>();
    const reading = onItsWay<CloudConsent>();
    const change = order.change(() => changing.promise);
    const afresh = order.read(() => reading.promise);
    reading.arrive(given);
    changing.arrive(takenBack);
    expect(await afresh).toEqual(given);
    expect(await change).toBeNull();
  });

  it("keeps every answer that nothing began after", async () => {
    const order = new ConsentOrder();
    expect(await order.read(async () => given)).toEqual(given);
    expect(await order.change(async () => takenBack)).toEqual(takenBack);
    expect(await order.read(async () => never)).toEqual(never);
  });
});

describe("a change, over the connected runtime and its stand-in for the API", () => {
  const OWNER_A = shopToken(SHOP_A.id, "owner");
  const SERVER_NOW = T0 + 600_000;

  /** The connected runtime as the app runs it, for a person who owns shop A and helps at shop B, with the API's consent route.
   *  `put` stands in for the route's answer to a change when it should not answer as it does, and says whether the change was
   *  written before that answer: an answer lost on its way back follows a write, and a refusal does not. `get` stands in for the
   *  route's answer to a read in the same way. */
  async function connected(first: { cloudWork: boolean; updatedAt?: string }, put?: () => { answer: FakeAnswer; wrote: boolean } | null, get?: () => FakeAnswer | null) {
    const api = fakeApi();
    const served = serveShops(api, [SHOP_A, SHOP_B]);
    let kept: Record<string, unknown> = { ...first };
    const owner = (bearer: string | null | undefined) => (bearer ? served.tokens.get(bearer)?.role === "owner" : false);
    api
      .on("GET", CONSENT_PATH, (req) => get?.() ?? (owner(req.bearer) ? { status: 200, json: kept } : { status: 403, json: { error: "owner_only" } }))
      .on("PUT", CONSENT_PATH, (req) => {
        if (!owner(req.bearer)) return { status: 403, json: { error: "owner_only" } };
        const { enabled } = req.body as { enabled: boolean };
        const instead = put?.();
        if (!instead || instead.wrote) kept = { cloudWork: enabled, updatedAt: iso(Date.now()) };
        return instead?.answer ?? { status: 200, json: kept };
      });
    const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(SERVER_NOW)) });
    const rt = new HttpRuntime(new HttpHost({ session, cache: new ShopCache(memoryCacheStore()) }));
    await rt.connect();
    const calls: ConsentCalls = { read: () => rt.request("consent.read", {}), set: (shop, cloudWork) => rt.request("consent.set", { shop, cloudWork }) };
    return { api, rt, calls };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(SERVER_NOW);
    useMicrotaskCrypto();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gives it with exactly { enabled: true } and takes it back with exactly { enabled: false }, as the owner of the shop read", async () => {
    const { api, calls } = await connected({ cloudWork: false });
    const read = await calls.read();
    expect(read).toEqual({ shop: SHOP_A.id, cloudWork: false, at: null });
    const allowed = { shop: SHOP_A.id, cloudWork: true, at: SERVER_NOW / 1000 };
    expect(await consentSet(calls, read, true)).toEqual({ data: allowed, action: { type: "done" } });
    const off = await consentSet(calls, allowed, false);
    expect(off).toEqual({ data: { shop: SHOP_A.id, cloudWork: false, at: SERVER_NOW / 1000 }, action: { type: "done" } });
    expect(api.to("PUT", CONSENT_PATH).map((c) => [c.bearer, c.body])).toEqual([
      [OWNER_A, { enabled: true }],
      [OWNER_A, { enabled: false }],
    ]);
  });

  it("checks whether a change it heard nothing back from was made, and says done only when the API keeps what was asked", async () => {
    let instead: { answer: FakeAnswer; wrote: boolean } = { answer: { status: 502, text: "bad gateway" }, wrote: true };
    const { calls } = await connected({ cloudWork: true, updatedAt: iso(T0) }, () => instead);
    const read = await calls.read();
    // the API made the change and the answer was lost on its way back: it is done
    expect(await consentSet(calls, read, false)).toEqual({ data: { shop: SHOP_A.id, cloudWork: false, at: SERVER_NOW / 1000 }, action: { type: "done" } });
    // no answer, and the change was not made: the switch shows what the API keeps, and the words say it was not seen to be done
    instead = { answer: { status: 502, text: "bad gateway" }, wrote: false };
    const lost = await consentSet(calls, { ...read, cloudWork: false }, true);
    expect(lost).toEqual({ data: { shop: SHOP_A.id, cloudWork: false, at: SERVER_NOW / 1000 }, action: { type: "failed", message: t("rt.change.noReply") } });
    // the route refused it, so the consent is what it was, and the refusal is said
    instead = { answer: { status: 400, json: { error: "invalid_request" } }, wrote: false };
    const refused = await consentSet(calls, { ...read, cloudWork: false }, true);
    expect(refused).toEqual({ data: { shop: SHOP_A.id, cloudWork: false, at: SERVER_NOW / 1000 }, action: { type: "failed", message: t("rt.change.refused") } });
  });

  it("shows no switch when a change had no answer and the consent could not be read again, since it may have been made", async () => {
    let put: { answer: FakeAnswer; wrote: boolean } = { answer: { status: 400, json: { error: "invalid_request" } }, wrote: false };
    let get: FakeAnswer | null = null;
    const { calls } = await connected({ cloudWork: true, updatedAt: iso(T0) }, () => put, () => get);
    const read = await calls.read();
    get = { status: 502, text: "bad gateway" };
    // a refusal is the API's own answer, so nothing changed: the switch stays as it was read, and the refusal is said
    expect(await consentSet(calls, read, false)).toEqual({ data: read, action: { type: "failed", message: t("rt.change.refused") } });
    // the answer was lost on its way back, and the check could not read the consent: the page cannot say what it is
    put = { answer: { status: 502, text: "bad gateway" }, wrote: true };
    const unknown = { data: null, action: { type: "reset" }, message: t("consent.err.unknown") };
    expect(await consentSet(calls, read, false)).toEqual(unknown);
    // and so when the connection failed, which can be after the change went
    put = { answer: "offline", wrote: true };
    expect(await consentSet(calls, read, false)).toEqual(unknown);
  });

  it("sends nothing for a shop the person only helps at, and says so", async () => {
    const { api, calls } = await connected({ cloudWork: true, updatedAt: iso(T0) });
    const step = await consentSet(calls, { shop: SHOP_B.id, cloudWork: true, at: T0 / 1000 }, false);
    expect(step.action).toEqual({ type: "failed", message: t("consent.err.ownerOnly") });
    expect(api.to("PUT", CONSENT_PATH)).toEqual([]);
  });
});
