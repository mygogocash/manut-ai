import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DESIGN_POLICY as policy, addDesignNote, designFrameName, designMessage, parseDesignPick, type DesignPick } from "./designMode";
import { PageFrame } from "./LanePreview";
import { getCarried, setCarried, withCarried } from "../chat/box/carry";
import type { DesignPreview } from "./useDesignPreview";

const APP = { origin: "tauri://localhost", windows: false };
const SRC = "http://localhost:5373/";
const OTHER = "http://localhost:5374";
const source = readFileSync(new URL("./designModeScript.js", import.meta.url), "utf8");
const script = source.replace("__MANUT_DESIGN_POLICY__", () => JSON.stringify(policy)).replace("__MANUT_MASK_SPEC__", () => readFileSync(new URL("../../../../packages/mask-secrets/src/secrets.json", import.meta.url), "utf8"));
const payload = (over: Partial<DesignPick> = {}): DesignPick => ({ type: policy.selection, tag: "button", text: "Pay", attributes: { id: "pay" }, styles: Object.fromEntries(policy.styles.map((k) => [k, ""])), component: "CheckoutButton", ...over });
const wire = (over: Partial<DesignPick> = {}) => JSON.stringify(payload(over));

/** A bounded stand-in DOM executes the actual injected source, including hit tests and its closed shadow root. */
function guest(over: { top?: boolean; origin?: string; name?: string; parentOrigin?: string; windows?: boolean } = {}) {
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
  const target: any = { tagName: "BUTTON", getAttribute: (key: string) => attributes[key] ?? null,
    closest: () => false, getBoundingClientRect: () => ({ x: 10, y: 20, width: 80, height: 30 }),
    __reactFiber$test: { type: { displayName: "CheckoutButton" }, return: null } };
  const doc = {
    body: {}, documentElement: { appendChild: (el: any) => { overlay = el; } },
    createElement: create, elementFromPoint: vi.fn(() => target),
    createTreeWalker: () => { let index = 0; return { nextNode: () => nodes[index++] ?? null }; },
  };
  const styles: Record<string, string> = { color: "rgb(1, 2, 3)" };
  const win: any = { name: over.name ?? designFrameName(SRC, over.parentOrigin ?? APP.origin),
    location: { origin: over.origin ?? new URL(SRC).origin, href: SRC }, parent, top: parent,
    addEventListener: vi.fn((type: string, fn: (e: any) => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); }),
    removeEventListener: (type: string, fn: (e: any) => void) => listeners.get(type)?.delete(fn),
    getComputedStyle: () => ({ getPropertyValue: (name: string) => styles[name] ?? "" }),
  };
  if (over.top) win.top = win;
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
    { top: true }, { origin: OTHER }, { origin: APP.origin },
    { origin: "http://localhost:5207", parentOrigin: "http://localhost:5207", name: designFrameName("http://localhost:5207/", "http://localhost:5207") },
    { name: "" }, { name: "manut-design:{" }, { name: designFrameName("https://example.com/", APP.origin) },
    { name: designFrameName("http://127.0.0.1:5373/", APP.origin) }, { name: designFrameName("http://localhost:0/", APP.origin) },
    { name: designFrameName("http://localhost:99999/", APP.origin) }, { windows: true },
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
});

describe("the page's untrusted message boundary", () => {
  const frame = {} as Window;
  const event = (over: Record<string, unknown> = {}) => ({ source: frame, origin: new URL(SRC).origin, data: wire(), ...over });
  it("accepts only the iframe's own window object and exact origin", () => {
    expect(designMessage(event(), frame, SRC, APP)).toEqual(payload());
    for (const change of [{ source: {} as Window }, { origin: OTHER }, { origin: "null" }, { origin: "http://localhost:5373.attacker" }]) expect(designMessage(event(change), frame, SRC, APP)).toBeNull();
    expect(designMessage(event(), null, SRC, APP)).toBeNull();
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
  it("renders the note as text and wires Add, with a note required", () => {
    const add = vi.fn();
    const design: DesignPreview = { frame: { current: null }, enabled: false, pick: payload({ text: '<img src=x onerror="bad()">' }), note: "Make it blue", full: false, onToggle: vi.fn(), onLoad: vi.fn(), onNote: vi.fn(), onAdd: add, onCancel: vi.fn() };
    const html = renderToStaticMarkup(createElement(PageFrame, { src: SRC, reloads: 0, here: APP, design }));
    expect(html).toContain("&lt;img"); expect(html).not.toContain('<img src="x"');
    expect(html).toContain('data-testid="lane-design-add"');
    expect(html).toContain("then send it when you are ready");
    expect(add).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(createElement(PageFrame, { src: SRC, reloads: 0, here: APP, design: { ...design, note: "" } }))).toContain('disabled=""');
  });
});
