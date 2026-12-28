// The face components as they draw (item 322, upgraded in N4), with react-dom/server as the other component tests are: a
// member's face in its box on a 30% portrait ground across 20-144px (including 36px side menu), with optional ground-color
// ring for overlapping chat faces, a state dot below 24px, a person's round face that wears nothing, safe fallback on
// unknown names/malformed colours, and an accessible DrawnFace image only when it has words to be read by.
import { renderToString } from "react-dom/server";
import { FAMILY, PORTRAIT_CORNER, type FaceLook } from "@manut/faces";
import { beforeEach, describe, expect, it } from "vitest";
import type { Bot } from "../lib/protocol";
import { getStore } from "../state/store";
import { Avatar, DrawnFace, PersonFace } from "./Avatar";
import { SIDE_MENU_FACE } from "./face";

const bot = (name: string, display_name: string, running = false) => ({ name, display_name, status: "online", running }) as unknown as Bot;
/** The face's box: the span that opens the markup, up to its own markup. */
const box = (html: string) => /^<span [^>]*>/.exec(html)?.[0] ?? "";
/** The state the drawing itself shows, from the package's svg. */
const drawn = (html: string) => /<svg [^>]*class="mf" data-s="([a-z]+)"/.exec(html)?.[1];

beforeEach(() => {
  // Nam is at work, Pim is at rest
  getStore().dispatch({ type: "bots", bots: [bot("buddy", "Manut"), bot("nam", "Nam", true), bot("pim", "Pim")] });
});

describe("a member's face", () => {
  it("is the member's drawn face at rest, hidden from a screen reader, where its name is written beside it", () => {
    const html = renderToString(<Avatar bot="pim" size={40} />);
    expect(box(html)).toBe('<span class="ui-av" style="width:40px;height:40px" data-face="pim" aria-hidden="true">');
    expect(drawn(html)).toBe("idle");
    expect(html).toMatch(/<svg [^>]*width="40" height="40"/);
  });

  it("shows what the member is doing only where it is live, and Nam at work draws the working face", () => {
    // not live (a message, History, Settings): the face at rest, even while the member works
    expect(box(renderToString(<Avatar bot="nam" size={40} />))).not.toContain("data-s=");
    const live = renderToString(<Avatar bot="nam" size={40} live />);
    expect(box(live)).toContain('data-s="work"');
    expect(drawn(live)).toBe("work");
    // big enough for the drawing to say it: no dot
    expect(box(live)).not.toMatch(/class="[^"]*\bdot\b/);
  });

  it("wears the state's dot below 24px, where the drawing is too small to say the state", () => {
    expect(box(renderToString(<Avatar bot="nam" size={18} live />))).toBe('<span class="ui-av dot" style="width:18px;height:18px" data-face="nam" data-s="work" aria-hidden="true">');
    expect(box(renderToString(<Avatar bot="pim" size={18} state="ask" />))).toContain('class="ui-av dot"');
    // a state with no dot wears none, however small
    expect(box(renderToString(<Avatar bot="pim" size={18} state="join" />))).toBe('<span class="ui-av" style="width:18px;height:18px" data-face="pim" data-s="join" aria-hidden="true">');
  });

  it("takes a state set outright, as the chat's waiting face asks and a member just added joins", () => {
    const join = renderToString(<Avatar bot="nam" size={40} live state="join" />);
    expect(box(join)).toContain('data-s="join"');
    expect(drawn(join)).toBe("join");
  });

  it("draws a thread's or a folder chat's member, with its classes and optional ground-color ring kept", () => {
    const html = renderToString(<Avatar bot="fold:nam:s1" size={28} className="msg-face" />);
    expect(box(html)).toBe('<span class="ui-av msg-face" style="width:28px;height:28px" data-face="nam" aria-hidden="true">');
    const ringed = renderToString(<Avatar bot="nam" size={28} ring />);
    expect(box(ringed)).toBe('<span class="ui-av ring" style="width:28px;height:28px" data-face="nam" aria-hidden="true">');
  });

  it("draws Manut on the 30% portrait ground across sizes 20-144px (including 36px side menu)", () => {
    const sideMenu = renderToString(<Avatar bot="buddy" size={SIDE_MENU_FACE} />);
    expect(box(sideMenu)).not.toContain(" round");
    expect(sideMenu).toContain('width="36" height="36"');
    expect(sideMenu).toContain('data-head="manut"');
    expect(sideMenu).toContain(`rx="${PORTRAIT_CORNER}"`);
    const large = renderToString(<Avatar bot="buddy" size={64} />);
    expect(large).toContain(`<rect width="512" height="512" rx="${PORTRAIT_CORNER}"/>`);
    for (const size of [20, 36, 56, 144]) {
      const sized = renderToString(<Avatar bot="nam" size={size} />);
      expect(sized, String(size)).toContain(`width="${size}" height="${size}"`);
    }
  });

  it("names each face's clip paths after the face, so two faces of one member on a page each draw their own", () => {
    const html = renderToString(
      <>
        <Avatar bot="nam" size={40} />
        <Avatar bot="nam" size={40} />
      </>,
    );
    const frameIds = [...html.matchAll(/<clipPath id="(c[^"]+)"/g)].map((m) => m[1]);
    const bodyIds = [...html.matchAll(/<clipPath id="(b[^"]+)"/g)].map((m) => m[1]);
    expect(frameIds).toHaveLength(2);
    expect(new Set(frameIds).size).toBe(2);
    expect(bodyIds).toHaveLength(2);
    expect(new Set(bodyIds).size).toBe(2);
    for (const id of [...frameIds, ...bodyIds]) expect(id, id).toMatch(/^[cb][\w-]+$/);
  });

  it("falls back safely to a plain member for unknown bots or untrusted ids", () => {
    const html = renderToString(<Avatar bot="unknown-member" size={36} />);
    expect(html).toContain('data-head="plain"');
    expect(html).not.toMatch(/<script|javascript:|href=/i);
  });
});

describe("a person's face", () => {
  it("is round and wears nothing, so nobody mistakes an AI member for a person", () => {
    const owner = renderToString(<PersonFace id={null} size={24} />);
    expect(box(owner)).toBe('<span class="ui-av round" style="width:24px;height:24px" data-person="owner" aria-hidden="true">');
    expect(owner).toMatch(/<circle /);
    expect(box(renderToString(<PersonFace id="h1" size={40} />))).toContain('data-person="h1"');
    expect(box(renderToString(<PersonFace id="h1" size={28} ring />))).toContain('class="ui-av round ring"');
  });
});

describe("a look drawn on its own", () => {
  it("is an image read by its words when it has them, and hidden from a screen reader when it has none or empty label", () => {
    const named = renderToString(<DrawnFace look={FAMILY.kit} size={144} label="Kit, sky, with a cap" testId="look-preview" />);
    expect(box(named)).toBe('<span class="ui-av" style="width:144px;height:144px" data-s="idle" role="img" aria-label="Kit, sky, with a cap" data-testid="look-preview">');
    const plain = renderToString(<DrawnFace look={FAMILY.kit} state="ask" size={36} />);
    expect(box(plain)).toBe('<span class="ui-av" style="width:36px;height:36px" data-s="ask" aria-hidden="true">');
    expect(drawn(plain)).toBe("ask");
    const emptyLabel = renderToString(<DrawnFace look={FAMILY.kit} size={20} label="" />);
    expect(box(emptyLabel)).toContain('aria-hidden="true"');
    expect(box(emptyLabel)).not.toContain('role="img"');
  });

  it("renders malformed hex and unknown head safely as plain member with accessible label preserved", () => {
    const bad = { ground: "#fff", figure: "red", wear: "url(x)", head: "dragon" } as unknown as FaceLook;
    const html = renderToString(<DrawnFace look={bad} size={36} label="Fallback member" />);
    expect(box(html)).toContain('role="img" aria-label="Fallback member"');
    expect(html).toContain('data-head="plain"');
    expect(html).not.toMatch(/dragon|url\(x\)|#fff/i);
  });
});
