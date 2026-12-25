// The Add a member dialog as it is drawn at each of its first draws (AddMember.tsx; the redesign's team flow, "Add a member"), from
// the offer it is given. What a press does is the page's and addMemberRules.test.ts's (adding, renaming), and what the keyboard does
// in a real window is e2e/team-page.spec.ts's: this test runs where there is no DOM, so it reads what the markup says.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { createStore } from "../state/store";
import { MockHost, MockRuntime } from "../runtime/mock";
import type { AddMemberOffer } from "./addMemberRules";
import { withoutTags } from "../withoutTags";

const fixture = vi.hoisted(() => ({ snapshot: null as unknown }));
vi.mock("../state/store", async (original) => {
  const real = await original<typeof import("../state/store")>();
  // the card reads the store's actions when a button is pressed; drawing it needs only that there is one
  return { ...real, useStore: () => fixture.snapshot as ReturnType<typeof real.useStore> };
});
const { AddMemberCard } = await import("./AddMember");

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const noop = () => {};

const offer = (over: Partial<AddMemberOffer> = {}): AddMemberOffer => ({
  roles: [
    { name: "nam", displayName: "Nam", role: "Drafts replies to customers" },
    { name: "pim", displayName: "Pim", role: "Drafts posts and captions for your shop" },
    { name: "ton", displayName: "Ton", role: "Drafts the daily sales summary and flags refunds" },
  ],
  why: null,
  failed: false,
  names: ["Buddy"],
  renames: true,
  ...over,
});
const draw = (o: AddMemberOffer, first: string | null = null) => {
  setLang("en");
  return renderToString(<AddMemberCard offer={o} first={first} onClose={noop} onAdded={noop} />);
};

afterEach(() => setLang("en"));
const store = async () => {
  const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await s.actions.init();
  fixture.snapshot = s.getSnapshot();
};

describe("the first step: pick a role", () => {
  it("is a dialog named Add a member, on step 1 of 3, with each ready role a button in one named group, none marked chosen yet", async () => {
    await store();
    const html = draw(offer());
    expect(html).toMatch(/role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="[^"]+"/);
    expect(html).toContain('data-step="role"');
    expect(words(html)).toContain("Add a member");
    expect(words(html)).toContain("Step 1 of 3");
    expect(html).toMatch(/role="group"[^>]*aria-label="Ready roles"/);
    // a press picks the role and moves on, so each is a plain button (CodeRabbit, 5 Dec 2026)
    expect(html).not.toMatch(/role="radio/);
    for (const name of ["nam", "pim", "ton"]) {
      const tile = html.match(new RegExp(`<button[^>]*data-testid="addm-role-${name}"[^>]*>`))?.[0] ?? "";
      expect(tile, name).toMatch(/type="button"/);
      expect(tile, name).not.toContain("aria-current");
    }
    expect(words(html)).toContain("Drafts posts and captions for your shop");
  });

  it("puts Start from scratch last, drawn and unavailable with its reason, never hidden", async () => {
    await store();
    const html = draw(offer());
    expect(html.indexOf('data-testid="addm-scratch"')).toBeGreaterThan(html.indexOf('data-testid="addm-role-ton"'));
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-testid="addm-scratch"/);
    expect(words(html)).toContain("Starting from scratch is not available yet. Pick a ready role.");
    // the reason is the button's description, from beside it, and is shown
    expect(html).toMatch(/aria-describedby="[^"]+-scratch"/);
    expect(html).toContain('data-testid="addm-scratch-why"');
  });

  it("unlocks Start from scratch when onStartFromScratch is provided", async () => {
    await store();
    const html = renderToString(
      <AddMemberCard offer={offer()} first={null} onClose={() => {}} onAdded={() => {}} onStartFromScratch={() => {}} />,
    );
    expect(html).toContain('data-testid="addm-scratch"');
    expect(html).not.toMatch(/<button[^>]*aria-disabled="true"[^>]*data-testid="addm-scratch"/);
    expect(words(html)).toContain("Design a character with your own name, role, style, skills, and connected tools.");
  });

  it("has Cancel and no Add yet: a role is picked before anything can be added", async () => {
    await store();
    const html = draw(offer());
    expect(html).toContain('data-testid="addm-close"');
    expect(html).not.toContain('data-testid="addm-add"');
    expect(words(html)).toContain("Cancel");
  });

  it("says every ready role is already on the team when there is none to offer, and Start from scratch is still drawn", async () => {
    await store();
    const html = draw(offer({ roles: [] }));
    expect(html).toContain('data-testid="addm-none"');
    expect(words(html)).toContain("Every ready role is already on your team.");
    expect(html).toContain('data-testid="addm-scratch"');
    expect(html).not.toMatch(/aria-label="Ready roles"/);
  });

  it("says the roles did not load, in the flow's empty state, when they could not be read", async () => {
    await store();
    expect(words(draw(offer({ roles: [], failed: true })))).toContain("Couldn't load the ready roles. Close this and try again.");
  });
});

describe("the second step: name it and see what it may do", () => {
  it("opens on this step for a role chosen from a suggestion, with the template's name in the field", async () => {
    await store();
    const html = draw(offer(), "pim");
    expect(html).toContain('data-step="name"');
    expect(words(html)).toContain("Step 2 of 3");
    expect(html).toMatch(/<input[^>]*value="Pim"[^>]*data-testid="addm-name"|<input[^>]*data-testid="addm-name"[^>]*value="Pim"/);
    expect(words(html)).toContain("1 to 20 characters. Thai or Latin letters. Emoji are left out.");
  });

  it("lists each power with what the member does today, and says why the other answers cannot be chosen yet", async () => {
    await store();
    const html = draw(offer(), "nam");
    expect(words(html)).toContain("What Nam may do");
    for (const label of ["Read orders", "Check order status", "Reply to customers", "Place orders", "Change orders"]) expect(words(html), label).toContain(label);
    expect(html).toMatch(/data-testid="addm-power-read_orders"[^]*?data-answer="allowed"/);
    expect(html).toMatch(/data-testid="addm-power-place_orders"[^]*?data-answer="ask"/);
    // a screen reader hears that the answer is what is true today before the answer itself
    expect(words(html)).toContain("Today: Allowed");
    expect(words(html)).toContain("Today: Asks first");
    expect(words(html)).toContain("Money and posting can never be set to Allowed.");
    // and no row offers Never or Allowed as a thing to press: they are not drawn as controls
    expect(html.slice(html.indexOf('data-testid="addm-powers"'), html.indexOf('data-testid="addm-powers-why"'))).not.toMatch(/<button|<select/);
  });

  it("goes on with Next where a sign-in step follows, and says so on the step count", async () => {
    await store();
    const html = draw(offer(), "ton");
    expect(words(html)).toContain("Step 2 of 3");
    // the kit's button holds its idle word and its busy word in one cell, so the button keeps its width while it works
    expect(html).toMatch(/data-testid="addm-add"[^>]*><span class="k-faces"><span class="k-face"[^>]*>Next<\/span>/);
    expect(html).toContain('data-testid="addm-back"');
  });

  it("makes the name the runtime's where it cannot rename: shown, not editable, and it says why", async () => {
    await store();
    const html = draw(offer({ renames: false }), "pim");
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*data-testid="addm-name"|<input[^>]*data-testid="addm-name"[^>]*disabled=""/);
    expect(words(html)).toContain("This role joins as Pim. Choosing another name is not available yet.");
    // Add is then not held for a name
    expect(html).not.toMatch(/<button[^>]*aria-disabled="true"[^>]*data-testid="addm-add"/);
  });

  it("holds Add with the reason when the team already has that name", async () => {
    await store();
    const html = draw(offer({ names: ["Buddy", "Pim"] }), "pim");
    expect(words(html)).toContain("You already have a Pim.");
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-testid="addm-add"/);
  });

  it("holds Add with the offline reason, and never says it can be pressed", async () => {
    await store();
    const html = draw(offer({ why: "You're offline" }), "pim");
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-testid="addm-add"/);
    expect(words(html)).toContain("You're offline");
  });
});

describe("in each language", () => {
  it("is in the person's words, with the English meaning, in Japanese, Korean and Chinese", async () => {
    await store();
    for (const [lang, title, scratch] of [
      ["ja", "メンバーを追加", "ゼロから作る"],
      ["ko", "멤버 추가", "처음부터 만들기"],
      ["zh", "添加成员", "从头开始"],
    ] as const) {
      setLang(lang);
      const html = renderToString(<AddMemberCard offer={offer()} first={null} onClose={noop} onAdded={noop} />);
      expect(words(html), lang).toContain(title);
      expect(words(html), lang).toContain(scratch);
    }
  });
});
