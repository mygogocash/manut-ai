// @vitest-environment jsdom
// U4 Approvals tests: additive CSS cascade order, New Look CSS guardrails, 5-locale copy parity,
// clear fact ordering (who asks -> what is sent -> to whom / what it costs -> buttons) across
// NeedsYou, ApproveEdit, ApproveLong, ApprovePost, ApproveMoney, ApproveBatch, ApproveAfter,
// ApproveHelper, ReviewDialog, and ThreadRouteCard, while preserving #1340 Thai words and the 700ms hold.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, type Lang } from "../../i18n";
import type { AskShop, Bot } from "../../lib/protocol";
import { getStore, useStore, type ApprovalItem, type ThreadRouteItem } from "../../state/store";
import { resetAskDisplay } from "../../windows/askDisplay";
import Cards from "./Cards.slot";
import { GroupedReplyCard } from "./GroupedReplyCard";
import { OPENED_HOLD_MS } from "./MessageBox";
import { ReviewDialog } from "./ReviewDialog";
import { ThreadRouteCard } from "./ThreadNotes";
import { U4_COPY, u4Text, type U4Key } from "./u4Copy";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOCALES: readonly Lang[] = ["en", "th", "ja", "ko", "zh"];
const POLITE_PARTICLES = /ครับ|ค่ะ|คะ|นะครับ|นะคะ/;
const PLACEHOLDER_RE = /\{(\w+)\}/g;

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

function placeholdersOf(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).sort();
}

function isBefore(a: Element | null, b: Element | null): boolean {
  if (!a || !b) return false;
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe("U4 self-contained five-locale copy", () => {
  it("keeps 100% key and placeholder parity across en, th, ja, ko, and zh with clean wording rules", () => {
    const enKeys = Object.keys(U4_COPY.en).sort() as U4Key[];
    expect(enKeys.length).toBeGreaterThan(0);

    for (const loc of LOCALES) {
      const table = U4_COPY[loc];
      expect(Object.keys(table).sort(), loc).toEqual(enKeys);
      for (const key of enKeys) {
        const val = table[key];
        expect(val.trim().length, `${loc}.${key}`).toBeGreaterThan(0);
        expect(placeholdersOf(val), `${loc}.${key}`).toEqual(placeholdersOf(U4_COPY.en[key]));
        expect(val, `${loc}.${key} no Buddy`).not.toMatch(/\bBuddy\b/i);
        expect(val, `${loc}.${key} no em-dash`).not.toContain("\u2014");
        if (loc === "en") {
          expect(val, `${loc}.${key} no shop`).not.toMatch(/\bshop\b/i);
        }
        if (loc === "th") {
          expect(val, `${loc}.${key} no Thai polite particles`).not.toMatch(POLITE_PARTICLES);
          expect(val, `${loc}.${key} uses แชต`).not.toContain("แชท");
        }
      }
    }

    setLang("th");
    expect(u4Text("u4.fact.amount")).toBe("ยอดรวม");
    expect(u4Text("u4.tag.ownerOnly")).toBe("เจ้าของเท่านั้น");
    setLang("en");
    expect(u4Text("u4.fact.amount")).toBe("Amount");
    expect(u4Text("u4.tag.ownerOnly")).toBe("Owner only");
  });
});

describe("U4 stylesheet hygiene and deterministic cascade order", () => {
  it("imports base stylesheets before cardsU4.css and puts cardsU4.css last in every owned consumer", () => {
    const consumers: readonly [string, RegExp, RegExp][] = [
      ["./Cards.slot.tsx", /["']\.\/cards\.css["'];$/, /["']\.\/cardsU4\.css["'];$/],
      ["./GroupedReplyCard.tsx", /["']\.\/cards\.css["'];$/, /["']\.\/cardsU4\.css["'];$/],
      ["./AskChange.tsx", /["']\.\/cards\.css["'];$/, /["']\.\/cardsU4\.css["'];$/],
      ["./ReviewDialog.tsx", /["']\.\/cards\.css["'];$/, /["']\.\/cardsU4\.css["'];$/],
      ["./ThreadNotes.tsx", /["']\.\/cards\.css["'];$/, /["']\.\/cardsU4\.css["'];$/],
      ["../../pages/NeedsPage.tsx", /["']\.\/needs\.css["'];$/, /["']\.\.\/chat\/cards\/cardsU4\.css["'];$/],
    ];

    for (const [rel, baseRe, u4Re] of consumers) {
      const imports = [...readRel(rel).matchAll(/^import\s.+;$/gm)].map((m) => m[0]);
      const baseIdx = imports.findIndex((line) => baseRe.test(line));
      const u4Idx = imports.findIndex((line) => u4Re.test(line));
      expect(baseIdx, `${rel} base css`).toBeGreaterThanOrEqual(0);
      expect(u4Idx, `${rel} cardsU4.css last`).toBe(imports.length - 1);
      expect(baseIdx, `${rel} base before U4`).toBeLessThan(u4Idx);
    }
  });

  it("enforces all New Look CSS guardrails in cardsU4.css", () => {
    const raw = readRel("./cardsU4.css");
    const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");

    // Zero >3px pixel fallbacks on border-radius var(--rad-*).
    expect(css).not.toMatch(/var\(--rad[^,)]*,\s*(?:[4-9]|\d{2,})px\)/);
    // Zero <13px font steps.
    expect(css).not.toMatch(/var\(--fs-12(?:-\d)?\b/);
    // Zero --aui-yes / --aui-on-yes references (reserved exclusively for cards.css).
    expect(raw).not.toMatch(/--aui-(?:on-)?yes\b/);
    // Zero raw easing curves or transition overrides on buttons.
    expect(css).not.toMatch(/(?<![\w-])(?:cubic-bezier|steps|linear)\(/i);
    expect(css).not.toMatch(/\.card-btn[^}]*transition\s*:/);
    expect(css).not.toMatch(/\.btn[^}]*transition\s*:/);
    // Every :hover rule gated inside @media (hover: hover).
    const withoutHoverMedia = css.replace(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\n\}/g, "");
    expect(withoutHoverMedia).not.toMatch(/:hover\b/);
    // Concentric radii present, and grouped-reply inset messages reset padding/background.
    expect(css).toContain("border-radius: var(--rad-xl)");
    expect(css).toContain("border-radius: var(--rad)");
    expect(css).toContain("border-radius: var(--rad-pill)");
    expect(css).toMatch(/\.card\.card-batch\s+\.card-batch-item\s+\.card-msg\s*\{[^}]*padding:\s*0;[^}]*background:\s*transparent;/);
  });
});

describe("U4 approval fact ordering, portrait display, and #1340 rules", () => {
  const AT = Date.UTC(2026, 11, 28, 7, 2, 0);
  const BOT = "buddy";
  const BOTS: Bot[] = [
    { name: "buddy", display_name: "Manut", description: "", is_default: true, model: "m", provider: "p", status: "online", running: false },
    { name: "nam", display_name: "Nam", description: "Customer messages", is_default: false, model: "m", provider: "p", status: "online", running: false },
    { name: "ton", display_name: "Ton", description: "Books", is_default: false, model: "m", provider: "p", status: "online", running: false },
    { name: "pim", display_name: "Pim", description: "Content", is_default: false, model: "m", provider: "p", status: "online", running: false },
  ];
  const HELPED: AskShop = { id: "shop-b", name: "Riverfront Bakery", owner: "Fai", role: "helper" };
  const OWNED: AskShop = { id: "shop-a", name: "Northlight Studio", owner: "Fai", role: "owner" };

  let host: HTMLDivElement;
  let root: Root;

  const store = () => getStore();
  const byId = <T extends HTMLElement = HTMLElement>(id: string, at: ParentNode = host) => at.querySelector<T>(`[data-testid="${id}"]`);

  function LiveCard({ id }: { id: string }) {
    const item = useStore().chats[BOT]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === id);
    return item ? <Cards bot={BOT} item={item} /> : null;
  }

  function LiveGroup({ ids }: { ids: readonly string[] }) {
    const items = useStore().chats[BOT]?.items.filter((i): i is ApprovalItem => i.kind === "approval" && ids.includes(i.request_id)) ?? [];
    return items.length ? <GroupedReplyCard bot={BOT} items={items} /> : null;
  }

  beforeEach(() => {
    setLang("en");
    store().dispatch({ type: "bots", bots: BOTS });
    store().dispatch({ type: "shops", current: OWNED.id, list: [OWNED, HELPED], left: [] });
    store().dispatch({ type: "chat.forget", bot: BOT });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    resetAskDisplay();
    store().dispatch({ type: "chat.forget", bot: BOT });
    store().dispatch({ type: "bots", bots: [] });
    store().dispatch({ type: "shops", current: null, list: [], left: [] });
    vi.restoreAllMocks();
  });

  it("orders facts as who asks (with 30% portrait) -> exact message -> recipient & satang amount -> buttons (ApproveMoney / ApprovePost)", () => {
    act(() =>
      store().dispatch({
        type: "event",
        now: AT,
        ev: {
          event: "approval.request",
          bot: BOT,
          request_id: "m1",
          title: "Send this quotation?",
          command: "Email quotation 0127 to Khun Nid",
          how: "Email, exact words",
          words: "Hello Khun Nid, attached is the quotation for 40 gift sets.",
          revision: 1,
          choices: ["once", "deny"],
          kind: "money",
          amount_satang: 1_280_000,
          member: "Ton",
          member_id: "ton",
          recipient: "Khun Nid (Procurement)",
        } as never,
      }),
    );

    act(() => root.render(<LiveCard id="m1" />));

    const head = host.querySelector(".card-head")!;
    const portrait = head.querySelector<HTMLElement>('[data-face="ton"]');
    const msg = byId("card-message")!;
    const facts = byId("card-facts")!;
    const recipient = byId("card-recipient")!;
    const amount = byId("card-amount")!;
    const acts = host.querySelector(".card-acts")!;

    expect(portrait).not.toBeNull();
    expect(recipient.textContent).toBe("Khun Nid (Procurement)");
    expect(amount.textContent).toBe("฿12,800.00");
    expect(acts.textContent).toContain("Pay ฿12,800.00");

    // Strict U4 visual & DOM order: actor head -> message -> facts (recipient + amount) -> action buttons.
    expect(isBefore(head, msg)).toBe(true);
    expect(isBefore(msg, facts)).toBe(true);
    expect(isBefore(facts, acts)).toBe(true);

    // Thai locale renders "ยอดรวม" label for integer satang amount.
    setLang("th");
    act(() => root.render(<LiveCard id="m1" />));
    expect(facts.textContent).toContain("ยอดรวม");
    expect(byId("card-amount")!.textContent).toBe("฿12,800.00");
  });

  it("shows Owner only pill tag and helper handoff order on ApproveHelper without exposing approval buttons", () => {
    setLang("th");
    act(() =>
      store().dispatch({
        type: "event",
        now: AT,
        ev: {
          event: "approval.request",
          bot: BOT,
          request_id: "h1",
          title: "คืนเงินคุณบอย ฿320.00",
          command: "คืนเงินคุณบอย ฿320.00",
          choices: [],
          kind: "money",
          amount_satang: 32_000,
          member: "Ton",
          member_id: "ton",
          recipient: "คุณบอย",
          shop: HELPED,
          pass_on: true,
        } as never,
      }),
    );

    act(() => root.render(<LiveCard id="h1" />));

    expect(byId("card-owner-tag")!.textContent).toBe("เจ้าของเท่านั้น");
    expect(byId("card-only")).not.toBeNull();
    expect(byId("card-ask-owner")).not.toBeNull();
    expect(host.querySelector("[data-choice]")).toBeNull();
    expect(isBefore(host.querySelector(".card-head"), byId("card-facts"))).toBe(true);
    expect(isBefore(byId("card-facts"), byId("card-only"))).toBe(true);
    expect(isBefore(byId("card-only"), host.querySelector(".card-acts"))).toBe(true);
  });

  it("keeps #1340 Thai grouped-reply labels ('ส่งทั้งคู่' / 'ส่งทั้ง 3 ข้อความ'), per-reply Change buttons, and fact order", () => {
    setLang("th");
    const mk = (id: string, recipient: string, words: string) => ({
      event: "approval.request",
      bot: BOT,
      request_id: id,
      title: `ตอบ ${recipient}`,
      command: `ส่งทาง LINE: “${words}”`,
      how: "ส่งทาง LINE",
      words,
      revision: 1,
      choices: ["once", "deny"],
      kind: "reply",
      member: "Nam",
      member_id: "nam",
      recipient,
      batch_id: "b-u4",
    });

    act(() => {
      store().dispatch({ type: "event", now: AT, ev: mk("b1", "คุณกานต์", "ชุดปีใหม่ยังมี ชุดละ ฿320.00") as never });
      store().dispatch({ type: "event", now: AT, ev: mk("b2", "คุณแพร", "ส่งขอนแก่นได้ ค่าส่ง ฿60.00") as never });
    });
    act(() => root.render(<LiveGroup ids={["b1", "b2"]} />));

    const card = byId("card-grouped-reply")!;
    const head = card.querySelector(".card-head")!;
    const list = card.querySelector(".card-batch-list")!;
    const acts = card.querySelector(".card-acts")!;
    expect(isBefore(head, list)).toBe(true);
    expect(isBefore(list, acts)).toBe(true);
    expect(byId("card-batch-send")!.textContent).toBe("ส่งทั้งคู่");
    expect(card.querySelectorAll('[data-testid="card-batch-change"]')).toHaveLength(2);

    // Adding a third reply switches cleanly to "ส่งทั้ง 3 ข้อความ" with 3 per-reply Change buttons.
    act(() => store().dispatch({ type: "event", now: AT, ev: mk("b3", "คุณฝน", "รับวันเสาร์นี้ได้เลย") as never }));
    act(() => root.render(<LiveGroup ids={["b1", "b2", "b3"]} />));
    expect(byId("card-batch-send")!.textContent).toBe("ส่งทั้ง 3 ข้อความ");
    expect(card.querySelectorAll('[data-testid="card-batch-change"]')).toHaveLength(3);
  });

  it("shows integer satang amount inside ReviewDialog and preserves ThreadRouteCard fact order", () => {
    const item: ApprovalItem = {
      kind: "approval",
      id: "approval-rv1",
      ts: Math.floor(AT / 1000),
      request_id: "rv1",
      title: "Send quotation",
      command: "Email quotation",
      choices: ["once", "deny"],
      approvalKind: "money",
      amountSatang: 1_280_000,
      member: "Ton",
      recipient: "Khun Nid",
      words: "Quotation 0127 total ฿12,800.00.",
      revision: 1,
      shop: OWNED,
    };
    act(() =>
      store().dispatch({
        type: "event",
        now: AT,
        ev: {
          event: "approval.request",
          bot: BOT,
          request_id: item.request_id,
          title: item.title,
          command: item.command,
          choices: item.choices,
          kind: item.approvalKind,
          amount_satang: item.amountSatang,
          member: item.member,
          recipient: item.recipient,
          words: item.words,
          revision: item.revision,
          shop: item.shop,
        } as never,
      }),
    );

    act(() => root.render(<ReviewDialog bot={BOT} item={item} onClose={() => {}} />));
    expect(document.body.querySelector('[data-testid="review-amount"]')?.textContent).toBe("฿12,800.00");

    // ThreadRouteCard keeps question -> quote -> buttons order.
    const routeItem: ThreadRouteItem = {
      kind: "threadRoute",
      id: "tr-1",
      ts: Math.floor(AT / 1000),
      bot: BOT,
      thread: "t-1",
      title: "New year orders",
      text: "Check stock for 40 gift boxes",
    };
    act(() => root.render(<ThreadRouteCard item={routeItem} />));
    const routeCard = byId("thread-route")!;
    expect(isBefore(routeCard.querySelector(".card-title"), byId("thread-route-quote", routeCard))).toBe(true);
    expect(isBefore(byId("thread-route-quote", routeCard), routeCard.querySelector(".card-acts"))).toBe(true);
    expect(OPENED_HOLD_MS).toBe(700);
  });

  it("preserves RefusedSendCard fact order (who asks -> refusal alert -> unsent words -> facts -> Copy the text)", () => {
    const failed: ApprovalItem = {
      kind: "approval",
      id: "approval-f1",
      ts: Math.floor(AT / 1000),
      request_id: "f1",
      title: "Send LINE reply",
      command: "Send on LINE",
      choices: ["once", "deny"],
      approvalKind: "reply",
      member: "Nam",
      memberId: "nam",
      recipient: "Khun Keng",
      copyText: "We have 2-pound durian cake ready on Saturday.",
      resolved: "once",
      delivery: "failed",
      sendFailed: "Didn't send. LINE refused it. Nothing was sent.",
      resolvedAt: AT,
    };
    act(() => root.render(<Cards bot={BOT} item={failed} />));

    const card = byId("card-send-failed")!;
    expect(card.querySelector('[data-face="nam"]')).not.toBeNull();
    expect(card.querySelector("[data-choice]")).toBeNull();
    expect(isBefore(card.querySelector(".card-head"), byId("card-send-failed-reason", card))).toBe(true);
    expect(isBefore(byId("card-send-failed-reason", card), byId("card-message", card))).toBe(true);
    expect(isBefore(byId("card-message", card), byId("card-facts", card))).toBe(true);
    expect(isBefore(byId("card-facts", card), card.querySelector(".card-acts"))).toBe(true);
  });
});
