import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DESIGN_POLICY as policy, addDesignNote, designArrival, designFrameName, designMessage, designQuote, parseDesignPick, sendDesignControl, type DesignPick } from "./designMode";
import { PageFrame } from "./LanePreview";
import { cutQuote, getCarried, setCarried, withCarried } from "../chat/box/carry";
import type { DesignPreview } from "./useDesignPreview";

const APP = { origin: "tauri://localhost", windows: false };
const SRC = "http://localhost:5373/";
const OTHER = "http://localhost:5374";
const source = readFileSync(new URL("./designModeScript.js", import.meta.url), "utf8");
const script = source.replace("__MANUT_DESIGN_POLICY__", () => JSON.stringify(policy)).replace("__MANUT_MASK_SPEC__", () => readFileSync(new URL("../../../../packages/mask-secrets/src/secrets.json", import.meta.url), "utf8"));
const payload = (over: Partial<DesignPick> = {}): DesignPick => ({ type: policy.selection, tag: "button", text: "Pay", attributes: { id: "pay" }, styles: Object.fromEntries(policy.styles.map((k) => [k, ""])), component: "CheckoutButton", ...over });
const wire = (over: Partial<DesignPick> = {}) => JSON.stringify(payload(over));

/** A bounded stand-in DOM executes the actual injected source, including hit tests and its closed shadow root. */
function guest(over: { top?: boolean; nested?: boolean; origin?: string; name?: string; parentOrigin?: string; windows?: boolean; href?: string; tag?: string } = {}) {
  const listeners = new Map<string, Set<(event: any) => void>>();
  const posted = vi.fn();
  const parent = { postMessage: posted };
  let overlay: any = null;
  const create = () => {
    const events: Record<string, (event: any) => void> = {};
    return { style: {} as Record<string, string>, events, id: "", children: [] as any[],
      addEventListener: (name: string, fn: (e: any) => void) => { events[name] = fn; },
      remove: vi.fn(), appendChild(child: any) { this.children.push(child); },
      attachShadow() { const shadow = create(); this.children.push(shadow); return shadow; },
    };
  };
  const attributes: Record<string, string> = { id: "pay" };
  const nodes: { nodeValue: string; parentElement: { closest: () => boolean } }[] = [];
  const target: any = { tagName: over.tag ?? "BUTTON", getAttribute: (key: string) => attributes[key] ?? null,
    closest: () => false, getBoundingClientRect: () => ({ x: 10, y: 20, width: 80, height: 30 }),
    __reactFiber$test: { type: { displayName: "CheckoutButton" }, return: null } };
  const doc = {
    body: {}, documentElement: { appendChild: (el: any) => { overlay = el; } },
    createElement: create, elementFromPoint: vi.fn(() => target),
    createTreeWalker: () => { let index = 0; return { nextNode: () => nodes[index++] ?? null }; },
  };
  const styles: Record<string, string> = { color: "rgb(1, 2, 3)" };
  const win: any = { name: over.name ?? designFrameName(SRC, over.parentOrigin ?? APP.origin),
    location: { origin: over.origin ?? new URL(SRC).origin, href: over.href ?? SRC }, parent, top: parent,
    addEventListener: vi.fn((type: string, fn: (e: any) => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); }),
    removeEventListener: (type: string, fn: (e: any) => void) => listeners.get(type)?.delete(fn),
    getComputedStyle: () => ({ getPropertyValue: (name: string) => styles[name] ?? "" }),
  };
  // a top window is its own top and its own parent, as the browser makes it
  if (over.top) { win.top = win; win.parent = win; }
  // a frame inside the preview's own page has the preview's window as its parent, not the app's
  if (over.nested) win.top = {};
  const context = createContext({ window: win, navigator: { platform: over.windows ? "Win32" : "MacIntel" }, document: doc, URL, NodeFilter: { SHOW_TEXT: 4 } });
  runInContext(script, context, { timeout: 1000 });
  const dispatch = (type: string, event: any) => listeners.get(type)?.forEach((fn) => fn(event));
  const control = (enabled: boolean, origin = APP.origin, sender: any = parent) => dispatch("message", { source: sender, origin, data: JSON.stringify({ type: policy.control, enabled }) });
  const click = () => overlay.events.click({ clientX: 12, clientY: 22, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() });
  const text = (value: string, sensitive = false) => nodes.push({ nodeValue: value, parentElement: { closest: () => sensitive } });
  return { win, control, click, dispatch, attributes, styles, target, posted, text, doc, overlay: () => overlay };
}

describe("the all-frames script's guard", () => {
  it.each([
    { top: true }, { nested: true }, { origin: OTHER }, { origin: APP.origin },
    { origin: "http://localhost:5207", parentOrigin: "http://localhost:5207", name: designFrameName("http://localhost:5207/", "http://localhost:5207") },
    { name: "" }, { name: "manut-design:{" }, { name: "x".repeat(1025) }, { name: "manut-design;" + JSON.stringify({ src: SRC, parentOrigin: APP.origin }) },
    // the address the frame really has is the one its name gives, but the frame's rules refuse that address
    { origin: "https://example.com", name: designFrameName("https://example.com/", APP.origin) },
    { origin: "http://127.0.0.1:5373", name: designFrameName("http://127.0.0.1:5373/", APP.origin) },
    { origin: "http://localhost:0", name: designFrameName("http://localhost:0/", APP.origin) },
    { origin: "http://localhost:99999", name: designFrameName("http://localhost:99999/", APP.origin) },
    { origin: "http://localhost:5373", name: designFrameName("http://localhost:5373/page", APP.origin) },
    // an address the name gives that is not the one the frame has, and a parent that is not one of the app's
    { name: designFrameName("http://localhost:5373/", "https://evil.example") }, { name: designFrameName("http://localhost:5373/", "null") },
    { windows: true },
  ])("does nothing on an unapproved page: %j", (over) => {
    const g = guest(over);
    expect(g.win.addEventListener).not.toHaveBeenCalled();
    expect(g.overlay()).toBeNull();
    expect(g.posted).not.toHaveBeenCalled();
  });

  it("is dormant until its own parent and exact parent origin turn Design on", () => {
    const g = guest();
    expect(g.overlay()).toBeNull();
    g.control(true, "https://example.com"); g.control(true, APP.origin, {});
    expect(g.overlay()).toBeNull();
    g.control(true);
    expect(g.overlay().children[0].children).toHaveLength(1);
    g.overlay().events.mousemove({ clientX: 12, clientY: 22 });
    expect(g.overlay().children[0].children[0].style.display).toBe("block");
    g.control(false);
    expect(g.overlay().remove).toHaveBeenCalled();
  });
});

describe("Paradev's extraction with Manut AI's privacy limits", () => {
  it("picks tag, capped masked text, safe attributes, chosen styles and React name once, without input values or HTML", () => {
    const g = guest();
    Object.assign(g.attributes, { onclick: "danger()", value: "private input", "data-token": "private", "aria-valuetext": "private", href: "https://example.com/pay?customer=hidden#private", src: "data:image/png,hidden", class: "one ".repeat(100), title: "Nice ".repeat(150) });
    g.text("Pay ".repeat(100));
    g.text("private textarea contents", true);
    g.styles.color = "red";
    g.styles.width = "1px ".repeat(200);
    g.control(true); g.click();
    expect(g.posted).toHaveBeenCalledTimes(1);
    expect(g.posted.mock.calls[0][1]).toBe(APP.origin);
    const picked = JSON.parse(g.posted.mock.calls[0][0]);
    expect(picked.tag).toBe("button"); expect(picked.text).toHaveLength(policy.textMax);
    expect(picked.attributes.class).toHaveLength(policy.classMax);
    expect(picked.attributes.title).toHaveLength(policy.attributeMax);
    expect(picked.attributes.href).toBe("https://example.com/pay"); expect(picked.attributes.src).toBe("");
    expect(picked.attributes).not.toHaveProperty("onclick"); expect(picked.attributes).not.toHaveProperty("value");
    expect(picked.attributes).not.toHaveProperty("data-token"); expect(picked.attributes).not.toHaveProperty("aria-valuetext");
    expect(picked.styles.color).toBe("red"); expect(picked.styles.width).toHaveLength(policy.styleMax);
    expect(picked.component).toBe("CheckoutButton");
    expect(parseDesignPick(g.posted.mock.calls[0][0])).not.toBeNull();
    expect(g.overlay().remove).toHaveBeenCalled();
    expect(g.posted.mock.calls[0][0]).not.toContain("private");
  });

  it.each(["access_token=made-up", "Bearer fake123456789", "sk-FAKE0000000000000000TEST", "a".repeat(550) + " password=made-up", "data:text/html,test"])("masks before caps on both sides: %s", (fake) => {
    const g = guest(); g.text(fake); g.attributes.title = fake; g.styles.color = fake;
    g.target.__reactFiber$test.type.displayName = fake;
    g.control(true); g.click();
    const picked = JSON.parse(g.posted.mock.calls[0][0]);
    expect(picked.text).toBe("[redacted]"); expect(picked.attributes.title).toBe("[redacted]");
    expect(picked.styles.color).toBe("[redacted]"); expect(picked.component).toBe("[redacted]");
    const raw = payload({ text: fake.slice(0, 200), attributes: { title: fake.slice(0, 500) } });
    if (fake.length < 200) expect(parseDesignPick(JSON.stringify(raw))?.text).toBe("[redacted]");
  });

  it.each(["token=abc12345", "AKIAIOSFODNN7EXAMPLE"])("masks again on the page's side what a changed script would have let through: %s", (fake) => {
    // A message the script did not make is checked as if it were one: the page's own pass is the one that holds.
    const forged = payload({ text: fake, attributes: { title: fake }, component: fake });
    const read = parseDesignPick(JSON.stringify(forged));
    expect(read).not.toBeNull();
    expect([read!.text, read!.attributes.title, read!.component]).toEqual(["[redacted]", "[redacted]", "[redacted]"]);
  });

  it("excludes selected form controls and editable text and stops on Escape", () => {
    const g = guest(); g.target.closest = () => true; g.text("private form contents");
    g.control(true); g.click();
    expect(JSON.parse(g.posted.mock.calls[0][0]).text).toBe("");
    g.control(true);
    g.dispatch("keydown", { key: "Escape", preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() });
    expect(g.overlay().remove).toHaveBeenCalled();
    expect(g.posted).toHaveBeenCalledTimes(1);
  });

  it("bounds text work and omits values that cannot be masked in that budget", () => {
    const g = guest(); g.text("hello ".repeat(3000)); g.control(true); g.click();
    expect(JSON.parse(g.posted.mock.calls[0][0]).text).toBe("[redacted]");
  });

  it("never reads the script's own source for anything that reaches the shell, a key, HTML or the app's page", () => {
    // The same list guards design_mode.rs's copy of the script; here it runs in the desktop job whenever the script changes.
    for (const forbidden of ["__TAURI", "invoke(", "ipc://", "eval(", "Function(", "innerHTML", "outerHTML", "document.cookie", "localStorage", "sessionStorage", "fetch(", "XMLHttpRequest", "WebSocket", "window.open", "location.href =", "location.assign", "location.replace"]) {
      expect(source, forbidden).not.toContain(forbidden);
    }
    expect(source.match(/postMessage\(/g)).toHaveLength(1);
  });
});

describe("what the script sends is what the page reads", () => {
  /** A pick the script made on an ordinary page must reach the chip; the page ignores a message it cannot read, so a value
   *  the script sent in a form the page refuses would make that element impossible to pick, with nothing said. */
  const picked = (over: Parameters<typeof guest>[0], attributes: Record<string, string> = {}, tweak: (g: ReturnType<typeof guest>) => void = () => {}) => {
    const g = guest(over); Object.assign(g.attributes, attributes); tweak(g);
    g.control(true); g.click();
    expect(g.posted).toHaveBeenCalledTimes(1);
    const raw = g.posted.mock.calls[0][0] as string;
    const read = parseDesignPick(raw);
    expect(read, raw).not.toBeNull();
    return read!;
  };
  it("keeps a long custom element name and calls a name that is not one unknown", () => {
    expect(picked({ tag: "APP-PRODUCT-CARD-LIST-ITEM-WRAPPER" }).tag).toBe("app-product-card-list-item-wrapper");
    expect(picked({ tag: "o:p" }).tag).toBe("unknown");
    expect(picked({ tag: "x-" + "a".repeat(60) }).tag).toBe("unknown");
    expect(picked({ tag: "linearGradient" }).tag).toBe("lineargradient");
  });
  it("leaves out a link or picture address that masking refuses, or that is not http or https, instead of sending a word for it", () => {
    const slugPage = "http://localhost:5373/products/northlight-portal-special-edition/";
    expect(picked({ href: slugPage }, { href: "pay" }).attributes.href).toBe("");
    expect(picked({ href: slugPage }, { src: "cover.png" }).attributes.src).toBe("");
    // an absolute path takes only the page's origin, so it is shown
    expect(picked({ href: slugPage }, { src: "/images/cover.png" }).attributes.src).toBe("http://localhost:5373/images/cover.png");
    expect(picked({}, { href: "mailto:shop@example.com", action: "javascript:void(0)", src: "data:image/png;base64,AAAA" }).attributes).toMatchObject({ href: "", action: "", src: "" });
    expect(picked({}, { href: "https://example.com/pay?id=7#top", src: "/cover.png" }).attributes).toMatchObject({ href: "https://example.com/pay", src: "http://localhost:5373/cover.png" });
    // credentials in an address are masked whole, so the address is left out
    expect(picked({}, { href: "https://user:pass@example.com/pay" }).attributes.href).toBe("");
  });
  it("still reads an element with every kind of value at once", () => {
    const read = picked({ tag: "SECTION" }, { id: "hero", class: "css-1x2y3z-MuiButtonBase-root-MuiButton-root", name: "", alt: "", title: "", role: "", href: "/a/b", action: "", method: "post", "aria-label": "Pay now" }, (g) => g.text("Pay now"));
    expect(read.tag).toBe("section");
    expect(read.attributes["aria-label"]).toBe("Pay now");
  });
});

describe("the page's untrusted message boundary", () => {
  const frame = {} as Window;
  const event = (over: Record<string, unknown> = {}) => ({ source: frame, origin: new URL(SRC).origin, data: wire(), ...over });
  it("accepts only the iframe's own window object and exact origin", () => {
    expect(designMessage(event(), frame, SRC, APP)).toEqual(payload());
    for (const change of [{ source: {} as Window }, { origin: OTHER }, { origin: "null" }, { origin: "http://localhost:5373.attacker" }]) expect(designMessage(event(change), frame, SRC, APP)).toBeNull();
    expect(designMessage(event(), null, SRC, APP)).toBeNull();
    // no frame to compare with, and a message that names no window: still ignored
    expect(designMessage(event({ source: null }), null, SRC, APP)).toBeNull();
    expect(designMessage(event(), frame, SRC, { ...APP, windows: true })).toBeNull();
    expect(designMessage(event(), frame, SRC, { ...APP, origin: new URL(SRC).origin })).toBeNull();
  });
  it.each([
    {}, "{", "[]", wire({ type: "unknown" }), JSON.stringify({ ...payload(), html: "<script>" }),
    wire({ tag: "x".repeat(51) }), wire({ text: "a ".repeat(101) }), wire({ component: "a ".repeat(251) }),
    wire({ attributes: { title: "a ".repeat(251) } }), wire({ attributes: { class: "a ".repeat(101) } }),
    wire({ attributes: { onclick: "do()" } }), wire({ attributes: { value: "private" } }),
    wire({ attributes: { src: "data:image/png,private" } }), wire({ styles: {} }),
    wire({ styles: { ...payload().styles, color: "a ".repeat(251) } }), " ".repeat(policy.messageMax + 1),
  ])("ignores a wrong shape or oversized field", (data) => {
    expect(designMessage(event({ data }), frame, SRC, APP)).toBeNull();
  });
});

describe("what the app does with a message and with the switch", () => {
  const frame = {} as Window;
  const event = { source: frame, origin: new URL(SRC).origin, data: wire() };
  it("ignores a message the person did not ask for, even from the right window and origin", () => {
    expect(designArrival(false, event, frame, SRC, APP)).toBeNull();
    expect(designArrival(true, event, frame, SRC, APP)).toEqual(payload());
    expect(designArrival(true, { ...event, origin: OTHER }, frame, SRC, APP)).toBeNull();
    expect(designArrival(true, { ...event, source: {} as Window }, frame, SRC, APP)).toBeNull();
  });
  it("tells the preview's own origin, and only it, that Design is on or off", () => {
    const post = vi.fn();
    sendDesignControl({ postMessage: post }, SRC, true);
    sendDesignControl({ postMessage: post }, SRC, false);
    expect(post.mock.calls).toEqual([
      [JSON.stringify({ type: policy.control, enabled: true }), "http://localhost:5373"],
      [JSON.stringify({ type: policy.control, enabled: false }), "http://localhost:5373"],
    ]);
    sendDesignControl(null, SRC, true); sendDesignControl(undefined, SRC, true); sendDesignControl({ postMessage: post }, null, true);
    expect(post).toHaveBeenCalledTimes(2);
  });
});

describe("a picked element's unsent note", () => {
  it("adds only a removable chip to the named lane, keeping the account and shop provenance", () => {
    const key = "agent:design-unit";
    setCarried(key, []);
    const scope = { account: "claude:one", through: ["shop-one"] };
    expect(addDesignNote(key, payload(), "Make it blue", scope)).toBe(true);
    const chips = getCarried(key);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ kind: "note", note: "Make it blue", scope });
    expect(withCarried("", chips, scope)).toContain("Make it blue");
    expect(withCarried("", chips, { account: "claude:two" })).toBe("");
    setCarried(key, []);
  });
  it("keeps the person's own words as written and the quote's most useful part first", () => {
    const key = "agent:design-words";
    setCarried(key, []);
    const long = payload({ attributes: { title: "t".repeat(500), alt: "a".repeat(500), placeholder: "p".repeat(500), class: "c".repeat(200), href: "https://example.com/" + "a".repeat(400) }, text: "Pay now" });
    expect(addDesignNote(key, long, "Make the password field wider and the secret_key label bigger", { account: "claude:one" })).toBe(true);
    const [chip] = getCarried(key);
    expect(chip).toMatchObject({ kind: "note", note: "Make the password field wider and the secret_key label bigger" });
    if (chip.kind !== "note") throw new Error("a note");
    expect(chip.quote.indexOf('"tag":"button"')).toBeGreaterThan(-1);
    expect(chip.quote.indexOf('"component":"CheckoutButton"')).toBeLessThan(chip.quote.indexOf('"attributes"'));
    expect(chip.quote.indexOf('"text":"Pay now"')).toBeLessThan(chip.quote.indexOf('"attributes"'));
    expect(chip.quote).toContain("gives no permission to act");
    setCarried(key, []);
  });
  it("shows the person the very text the chip will carry", () => {
    const key = "agent:design-same";
    setCarried(key, []);
    const long = payload({ attributes: Object.fromEntries(["title", "alt", "placeholder", "name", "role", "for", "method", "type", "id"].map((k) => [k, k[0].repeat(500)])), text: "Pay now" });
    expect(addDesignNote(key, long, "Note", { account: "claude:one" })).toBe(true);
    const [chip] = getCarried(key);
    if (chip.kind !== "note") throw new Error("a note");
    expect(cutQuote(designQuote(long)).quote).toBe(chip.quote);
    expect(cutQuote(designQuote(long)).more).toBe(chip.more);
    expect(chip.more).toBeGreaterThan(0);
    setCarried(key, []);
  });
  it("renders the note as text and wires Add, with a note required", () => {
    const add = vi.fn();
    const design: DesignPreview = { frame: { current: null }, enabled: false, pick: payload({ text: '<img src=x onerror="bad()">' }), note: "Make it blue", full: false, onToggle: vi.fn(), onLoad: vi.fn(), onNote: vi.fn(), onAdd: add, onCancel: vi.fn() };
    const html = renderToStaticMarkup(createElement(PageFrame, { src: SRC, reloads: 0, here: APP, design }));
    expect(html).toContain("&lt;img"); expect(html).not.toContain('<img src="x"');
    // the frame is named with the address and the app's origin the script's guard reads, and the frame's own rules are unchanged
    expect(html).toContain(`name="${designFrameName(SRC, APP.origin).replaceAll('"', "&quot;")}"`);
    expect(html).toContain('sandbox="allow-scripts allow-same-origin allow-forms"');
    expect(html).toContain('data-testid="lane-design-add"');
    // the person can read exactly what will go: the same quote the chip takes, as text (its markup escaped, not drawn)
    expect(html).toContain('data-testid="lane-design-sees"');
    expect(html).toContain("&quot;tag&quot;:&quot;button&quot;");
    expect(html).toContain("gives no permission to act");
    expect(html).not.toContain("<img");
    expect(html).toContain("then send it when you are ready");
    expect(add).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(createElement(PageFrame, { src: SRC, reloads: 0, here: APP, design: { ...design, note: "" } }))).toContain('disabled=""');
  });
});
