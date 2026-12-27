import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import {
  buildReportPayload,
  REPORT_AREAS,
  REPORT_STUCK_AT,
  REPORT_TYPES,
} from "@manut/report-rules";
import { DICT, LANGS, setLang, t } from "../i18n";
import type { Job } from "../runtime/mission";
import type { ShopPeople } from "../runtime/people";
import type { AppState, ChatItem } from "../state/types";
import {
  closeTeamReportCard,
  collectKnownScrubContext,
  defaultDraft,
  defaultReportTransport,
  deleteAllSentReportCopies,
  deleteSentReportCopy,
  detectChatReportOffer,
  dismissWaitingReportOffer,
  extractKnownNamesFromRuntime,
  getTeamReportSnapshot,
  offerTeamReport,
  openTeamReportCard,
  reportApiOrigin,
  resetTeamReportStore,
  sendActiveTeamReport,
  setTeamReportPreference,
  syncTeamReportsFromStorage,
  TEAM_REPORTS_STORAGE_KEY,
  updateActiveTeamReportDraft,
  type ReportTransport,
} from "./teamReportStore";
import { TeamReportCardView } from "./TeamReportCard";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => {
      data.delete(k);
    },
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
  };
}

let storage: Storage;

beforeEach(() => {
  storage = memoryStorage();
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  resetTeamReportStore(storage);
  setLang("en");
});

afterEach(() => {
  closeTeamReportCard();
  setLang("en");
});

function unescapeHtml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

describe("teamReportStore and TeamReportCard", () => {
  it("starts with 'ask' preference, respects <= 3 offers per session and 24h cooldown per problem", () => {
    const t0 = Date.UTC(2026, 11, 27, 4, 0, 0);
    expect(getTeamReportSnapshot().local.preference).toBe("ask");

    // 1st offer succeeds.
    expect(offerTeamReport({ trigger: "job_failed", problemKey: "job_failed:sheet", chatKey: "buddy" }, t0)).toBe(true);
    expect(getTeamReportSnapshot().waitingOffer?.problemKey).toBe("job_failed:sheet");
    dismissWaitingReportOffer();

    // Same problem within 24h is refused.
    expect(
      offerTeamReport({ trigger: "job_failed", problemKey: "job_failed:sheet", chatKey: "buddy" }, t0 + 3_600_000),
    ).toBe(false);

    // 2nd and 3rd distinct problems in the same session succeed.
    expect(
      offerTeamReport({ trigger: "cannot_do", problemKey: "cannot_do:pdf", chatKey: "buddy" }, t0 + 1_000),
    ).toBe(true);
    dismissWaitingReportOffer();
    expect(
      offerTeamReport({ trigger: "answer_corrected", problemKey: "answer_corrected:line", chatKey: "buddy" }, t0 + 2_000),
    ).toBe(true);
    dismissWaitingReportOffer();

    // 4th offer in the same session is refused even for a brand-new problem key.
    expect(
      offerTeamReport({ trigger: "cannot_do", problemKey: "cannot_do:email", chatKey: "buddy" }, t0 + 3_000),
    ).toBe(false);

    // Next session (reset in-memory count while keeping localStorage): same problem still blocked until 24h passes.
    resetTeamReportStore(storage);
    expect(
      offerTeamReport(
        { trigger: "job_failed", problemKey: "job_failed:sheet", chatKey: "buddy" },
        t0 + 23 * 3_600_000,
      ),
    ).toBe(false);
    expect(
      offerTeamReport(
        { trigger: "job_failed", problemKey: "job_failed:sheet", chatKey: "buddy" },
        t0 + 24 * 3_600_000 + 1,
      ),
    ).toBe(true);
  });

  it("Never cancels waiting offers and open cards, and sends nothing that was waiting", async () => {
    const t0 = Date.UTC(2026, 11, 27, 4, 0, 0);
    const transport = vi.fn<ReportTransport>(async () => ({ ok: true, id: "rep_should_not_send" }));

    // Offer is waiting and card is opened.
    expect(offerTeamReport({ trigger: "job_failed", problemKey: "job_failed:chat", chatKey: "buddy" }, t0)).toBe(true);
    expect(openTeamReportCard({ happened: "something failed" })).toBe(true);
    const active = getTeamReportSnapshot().activeCard!;
    const payload = buildReportPayload(active.draft);

    // Switch to Never while the card is open.
    expect(setTeamReportPreference("never")).toBe(true);
    expect(getTeamReportSnapshot().local.preference).toBe("never");
    expect(getTeamReportSnapshot().waitingOffer).toBeNull();
    expect(getTeamReportSnapshot().activeCard).toBeNull();

    // Attempting to send what was waiting refuses and never touches transport.
    const res = await sendActiveTeamReport(payload.wire, payload.report, transport);
    expect(res).toEqual({ ok: false, error: "never" });
    expect(transport).not.toHaveBeenCalled();

    // Future offers and manual opens are also refused.
    expect(offerTeamReport({ trigger: "cannot_do", problemKey: "cannot_do:chat", chatKey: "buddy" }, t0 + 1000)).toBe(false);
    expect(openTeamReportCard()).toBe(false);
    expect(getTeamReportSnapshot().local.sent).toEqual([]);
  });

  it("fails closed as Never when saved state uses a newer version", async () => {
    storage.setItem(TEAM_REPORTS_STORAGE_KEY, JSON.stringify({ version: 99, preference: "ask", sent: [], lastOfferedByKey: {} }));
    resetTeamReportStore(storage);
    const snap = getTeamReportSnapshot();
    expect(snap.unsupportedVersion).toBe(true);
    expect(snap.local.preference).toBe("never");
    expect(setTeamReportPreference("ask")).toBe(false);
    expect(openTeamReportCard()).toBe(false);
  });

  it("renders the exact wire JSON in the card and sends those exact bytes byte-for-byte, then lets copies be deleted", async () => {
    const received: string[] = [];
    const transport: ReportTransport = async (wireBody) => {
      received.push(wireBody);
      return { ok: true, id: "rep_00000001_test" };
    };

    openTeamReportCard({
      type: "did_wrong",
      area: "fees_profit",
      stuckAt: "spreadsheet",
      errorCode: "ERR_SHEET_PARSE",
      appVersion: "0.1.2",
      model: "claude-sonnet",
      expected: "อยากให้คิดค่าธรรมเนียมตรง",
      happened: "คุณสมชาย โทร 081-234-5678 ยอด 5,200 บาท ร้านแสงทอง",
      workaround: "ตรวจเอง",
    });

    const card = getTeamReportSnapshot().activeCard!;
    const payload = buildReportPayload(card.draft, {
      workspaces: ["ร้านแสงทอง"],
      people: ["สมชาย"],
      customers: [],
    });

    // Render card preview and extract the exact text inside <pre data-testid="team-report-wire">...</pre>.
    const html = renderToString(
      <TeamReportCardView card={card} payload={payload} canSend onSend={() => undefined} />,
    );
    const preMatch = html.match(/<pre[^>]*data-testid="team-report-wire"[^>]*>([\s\S]*?)<\/pre>/);
    expect(preMatch).not.toBeNull();
    const displayedWire = unescapeHtml(preMatch![1]);
    expect(displayedWire).toBe(payload.wire);
    // Private details were scrubbed in the preview.
    expect(displayedWire).not.toContain("081-234-5678");
    expect(displayedWire).not.toContain("5,200");
    expect(displayedWire).not.toContain("สมชาย");
    expect(displayedWire).not.toContain("แสงทอง");

    // Nothing sent before clicking Send.
    expect(received).toHaveLength(0);

    // Send passes the exact wire shown in the card byte-for-byte.
    const sent = await sendActiveTeamReport(displayedWire, payload.report, transport, Date.UTC(2026, 11, 27, 5, 0));
    expect(sent).toEqual({ ok: true, id: "rep_00000001_test" });
    expect(received).toHaveLength(1);
    expect(Buffer.from(received[0], "utf8")).toEqual(Buffer.from(displayedWire, "utf8"));

    // Saved locally and deletable individually or all at once.
    expect(getTeamReportSnapshot().local.sent).toHaveLength(1);
    expect(getTeamReportSnapshot().local.sent[0].id).toBe("rep_00000001_test");
    deleteSentReportCopy("rep_00000001_test");
    expect(getTeamReportSnapshot().local.sent).toHaveLength(0);

    // Also test deleteAllSentReportCopies.
    closeTeamReportCard();
    openTeamReportCard({ happened: "second note" });
    const p2 = buildReportPayload(getTeamReportSnapshot().activeCard!.draft);
    await sendActiveTeamReport(p2.wire, p2.report, async () => ({ ok: true, id: "rep_2" }));
    expect(getTeamReportSnapshot().local.sent).toHaveLength(1);
    deleteAllSentReportCopies();
    expect(getTeamReportSnapshot().local.sent).toHaveLength(0);
  });

  it("keeps user edits intact when sending fails and allows editing before retry", async () => {
    openTeamReportCard({ happened: "sheet mismatch" });
    updateActiveTeamReportDraft({ workaround: "checked manually" });
    const card = getTeamReportSnapshot().activeCard!;
    const payload = buildReportPayload(card.draft);
    const res = await sendActiveTeamReport(payload.wire, payload.report, async () => ({
      ok: false,
      error: "rate_limited",
    }));
    expect(res).toEqual({ ok: false, error: "rate_limited" });
    const after = getTeamReportSnapshot().activeCard!;
    expect(after.sent).toBe(false);
    expect(after.sending).toBe(false);
    expect(after.error).toBe("rate_limited");
    expect(after.draft.happened).toBe("sheet mismatch");
    expect(after.draft.workaround).toBe("checked manually");
    expect(getTeamReportSnapshot().local.sent).toHaveLength(0);
  });

  it("detects job_failed, answer_corrected, and cannot_do without copying raw chat text", () => {
    const failedTurn: ChatItem[] = [
      { kind: "user", id: "u1", ts: 1, text: "เช็คไฟล์ spreadsheet ลูกค้าสมชาย 081-234-5678" },
      {
        kind: "activity",
        id: "a1",
        ts: 2,
        turn: {
          id: "t1",
          startedAt: 1000,
          endedAt: 2000,
          outcome: "error",
          error: "ERR_SHEET_PARSE failed on secret row",
          status: "",
          steps: [],
          skills: [],
          streaming: "",
        },
      },
    ];
    const d1 = detectChatReportOffer(failedTurn, { appVersion: "0.1.2", model: "claude-sonnet" });
    expect(d1?.trigger).toBe("job_failed");
    expect(d1?.draft.stuckAt).toBe("spreadsheet");
    expect(d1?.draft.errorCode).toBe("ERR_SHEET_PARSE");
    expect(d1?.draft.expected ?? "").toBe("");
    expect(d1?.draft.happened ?? "").toBe("");

    const corrected: ChatItem[] = [
      { kind: "assistant", id: "m1", ts: 1, text: "สรุปยอด LINE เรียบร้อย" },
      { kind: "user", id: "m2", ts: 2, text: "ผิดแล้ว ยอดของลูกค้าไม่ตรงเลย" },
    ];
    const d2 = detectChatReportOffer(corrected);
    expect(d2?.trigger).toBe("answer_corrected");
    expect(d2?.draft.stuckAt).toBe("line");
    expect(d2?.draft.happened ?? "").toBe("");

    const cannotDo: ChatItem[] = [
      { kind: "user", id: "c1", ts: 1, text: "ช่วยออกไฟล์ PDF ใบกำกับให้หน่อย" },
      { kind: "assistant", id: "c2", ts: 2, text: "ขออภัย ตอนนี้ยังทำไม่ได้กับไฟล์ PDF แบบนี้" },
    ];
    const d3 = detectChatReportOffer(cannotDo);
    expect(d3?.trigger).toBe("cannot_do");
    expect(d3?.draft.type).toBe("cannot_do");
    expect(d3?.draft.stuckAt).toBe("pdf");
  });

  it("collects known workspace, people, and customer names while never scrubbing 'Manut'", () => {
    const state = {
      ui: { shop: { person: "คุณนภา", shop: "บ้านกาแฟดาวเหนือ", sells: "", does: [], places: [], main: null } },
      shops: {
        list: [{ id: "s1", name: "ร้านแสงทอง", owner: "คุณปรีชา", role: "owner" }],
        left: [],
      },
      bots: [
        { name: "buddy", display_name: "Manut" },
        { name: "nam", display_name: "Nam" },
      ],
      chats: {
        buddy: {
          items: [
            {
              kind: "approval",
              id: "ap1",
              ts: 1,
              request_id: "r1",
              title: "Reply",
              command: "send",
              choices: [],
              recipient: "ลูกค้ากมล",
              passedOn: { name: "น้องมิ้นต์", note: "", at: 1 },
            },
          ],
        },
      },
      elsewhere: {
        nam: [{ id: "aw1", source: "line", label: "คุณวิชัย", title: "", started_at: 1, last_active: 1, message_count: 1, running: false }],
      },
      peeks: {},
    } as unknown as AppState;

    const ctx = collectKnownScrubContext(state, ["พี่ต้น"]);
    expect(ctx.workspaces).toContain("บ้านกาแฟดาวเหนือ");
    expect(ctx.workspaces).toContain("ร้านแสงทอง");
    expect(ctx.people).toContain("คุณนภา");
    expect(ctx.people).toContain("น้องมิ้นต์");
    expect(ctx.people).toContain("พี่ต้น");
    expect(ctx.people).not.toContain("Manut");
    expect(ctx.customers).toContain("ลูกค้ากมล");
    expect(ctx.customers).toContain("คุณวิชัย");

    const built = buildReportPayload(
      defaultDraft({
        happened: "Manut ส่งให้ ลูกค้ากมล ที่ ร้านแสงทอง ผิด",
      }),
      ctx,
    );
    expect(built.report.happened).toContain("Manut");
    expect(built.report.happened).not.toContain("ลูกค้ากมล");
    expect(built.report.happened).not.toContain("แสงทอง");
  });

  it("covers every closed-list id across all five languages with exact Thai ask and no Thai polite particles", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const id of REPORT_TYPES) {
        const key = `trp.type.${id}` as const;
        expect(t(key), `${lang} ${key}`).not.toBe(key);
      }
      for (const id of REPORT_AREAS) {
        const key = `trp.area.${id}` as const;
        expect(t(key), `${lang} ${key}`).not.toBe(key);
      }
      for (const id of REPORT_STUCK_AT) {
        const key = `trp.stuck.${id}` as const;
        expect(t(key), `${lang} ${key}`).not.toBe(key);
      }
    }
    expect(DICT.th["trp.askHint"]).toBe(
      "ช่วยให้ Manut เก่งขึ้นไหม เวลา Manut ทำงานไม่สำเร็จ เราอยากรู้ว่าติดเรื่องอะไร เราจะไม่เห็นแชท ไฟล์ หรือข้อมูลลูกค้าของคุณ",
    );
    expect(DICT.th["trp.pref.ask"]).toBe("ถามฉันทุกครั้ง");
    expect(DICT.th["trp.pref.never"]).toBe("ไม่ส่ง");

    const polite = /(?:ครับ|ค่ะ|คะ|นะคะ|นะครับ|จ้า)/;
    for (const [k, v] of Object.entries(DICT.th)) {
      if (!k.startsWith("trp.")) continue;
      expect(polite.test(v), `Thai polite particle in ${k}: ${v}`).toBe(false);
      expect(v, `em-dash in ${k}`).not.toContain("—");
    }
  });

  it("defaultReportTransport refuses in Practice mode and sends unauthenticated byte-for-byte JSON to /v1/reports when connected", async () => {
    // In Practice mode (no connected origin), returns not_connected without calling fetch.
    const spy = vi.fn<typeof fetch>();
    const origFetch = globalThis.fetch;
    globalThis.fetch = spy;
    try {
      expect(await defaultReportTransport('{"version":1}')).toEqual({ ok: false, error: "not_connected" });
      expect(spy).not.toHaveBeenCalled();

      // Configure a loopback connected origin and verify exact request shape.
      storage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "http://127.0.0.1:8787" }));
      spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, id: "rep_http_1" }), { status: 201 }));
      const wire = buildReportPayload(defaultDraft({ happened: "test failure" })).wire;
      const ok = await defaultReportTransport(wire);
      expect(ok).toEqual({ ok: true, id: "rep_http_1" });
      expect(spy).toHaveBeenCalledTimes(1);
      const [url, init] = spy.mock.calls[0];
      expect(url).toBe("http://127.0.0.1:8787/v1/reports");
      expect(init?.method).toBe("POST");
      expect(init?.credentials).toBe("omit");
      expect(init?.cache).toBe("no-store");
      expect(init?.body).toBe(wire);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers["content-type"]).toBe("application/json");
      expect(headers.authorization).toBeUndefined();
      expect(headers.Authorization).toBeUndefined();

      // 404 maps to disabled, 429 maps to rate_limited.
      spy.mockResolvedValueOnce(new Response('{"error":"not_found"}', { status: 404 }));
      expect(await defaultReportTransport(wire)).toEqual({ ok: false, error: "disabled" });
      spy.mockResolvedValueOnce(new Response('{"error":"rate_limited"}', { status: 429 }));
      expect(await defaultReportTransport(wire)).toEqual({ ok: false, error: "rate_limited" });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("Practice mode returns null API origin even when the build carries a builtInOrigin (Findings E2/F2)", () => {
    expect(reportApiOrigin({ mode: "practice" }, "https://api.manut.xyz")).toBeNull();
    expect(reportApiOrigin({ mode: "connected", origin: "https://dev.manut.xyz" }, "https://api.manut.xyz")).toBe(
      "https://dev.manut.xyz",
    );
  });

  it("inferSafeErrorCode refuses path segments and workspace names while keeping explicit codes (Finding A3)", () => {
    const fromPath: ChatItem[] = [
      {
        kind: "activity",
        id: "a-path",
        ts: 1,
        turn: {
          id: "t-path",
          startedAt: 1,
          endedAt: 2,
          outcome: "error",
          error: "Cannot open /Users/napa/napa_coffee_bkk/orders.xlsx",
          status: "",
          steps: [],
          skills: [],
          streaming: "",
        },
      },
    ];
    expect(detectChatReportOffer(fromPath)?.draft.errorCode).toBeNull();

    const fromShop: ChatItem[] = [
      { kind: "user", id: "u-shop", ts: 1, text: "hi", error: "Account SOMCHAI_SHOP rejected" },
    ];
    expect(detectChatReportOffer(fromShop)?.draft.errorCode).toBeNull();

    const fromKnownCode: ChatItem[] = [
      { kind: "user", id: "u-known", ts: 1, text: "hi", error: "request failed: provider_unreachable" },
    ];
    expect(detectChatReportOffer(fromKnownCode)?.draft.errorCode).toBe("provider_unreachable");
  });

  it("extracts helpers, invites, away cover, and job recipients from runtime data for scrubbing (Finding A1)", () => {
    const people: ShopPeople = {
      shop: "s1",
      owner: { name: "คุณอร", devices: 1 },
      helpers: [
        {
          id: "h1",
          name: "คุณมานี",
          identity: { kind: "email", address: "manee@example.test" },
          joinedAt: 1,
          devices: 1,
          hours: null,
          mayHours: false,
          sees: { sales: false, chats: true },
        },
      ],
      invites: [
        {
          id: "i1",
          name: "น้องบีม",
          identity: { kind: "email", address: "beam@example.test" },
          state: "pending",
          createdAt: 1,
          expiresAt: 2,
          link: null,
        },
      ],
      away: { helperId: "h1", name: "คุณมานี", until: 1_800_000_000, inForce: true },
    };
    const jobs: Job[] = [
      {
        id: "j1",
        title: "Reply",
        bot: "nam",
        stage: "sent",
        at: 1,
        goal: "",
        again: null,
        steps: [],
        summary: "",
        recipients: [{ name: "คุณพลอย", status: "delivered" }],
        costSatang: 0,
        tookSeconds: 1,
        trace: [],
      },
    ];
    const extra = extractKnownNamesFromRuntime(people, jobs);
    expect(extra.people).toContain("คุณมานี");
    expect(extra.people).toContain("น้องบีม");
    expect(extra.customers).toContain("คุณพลอย");

    const built = buildReportPayload(
      defaultDraft({ happened: "ส่งงานให้คุณมานีช่วยตอบลูกค้าคุณพลอยแล้วค้าง" }),
      { workspaces: [], people: extra.people, customers: extra.customers },
    );
    expect(built.report.happened).not.toContain("มานี");
    expect(built.report.happened).not.toContain("พลอย");
  });

  it("syncs across two windows without clobbering Never, losing sent history, or duplicating same-day offers (Findings B1/D1)", async () => {
    const t0 = Date.UTC(2026, 11, 27, 6, 0, 0);
    // Window B starts in "ask" with an active offer.
    expect(offerTeamReport({ trigger: "job_failed", problemKey: "job_failed:w1", chatKey: "buddy" }, t0)).toBe(true);
    expect(getTeamReportSnapshot().waitingOffer).not.toBeNull();

    // Window A writes "never" directly into shared localStorage.
    storage.setItem(
      TEAM_REPORTS_STORAGE_KEY,
      JSON.stringify({ version: 1, preference: "never", offeredAtByProblem: {}, sent: [] }),
    );

    // Window B receives a new failed job without a storage event firing first: must NOT overwrite "never" back to "ask".
    expect(offerTeamReport({ trigger: "cannot_do", problemKey: "cannot_do:w2", chatKey: "buddy" }, t0 + 1000)).toBe(false);
    expect(getTeamReportSnapshot().local.preference).toBe("never");
    expect(getTeamReportSnapshot().waitingOffer).toBeNull();
    expect(JSON.parse(storage.getItem(TEAM_REPORTS_STORAGE_KEY)!).preference).toBe("never");

    // Reset to "ask" and simulate Window A saving R1 while Window B holds stale memory and sends R2.
    storage.clear();
    resetTeamReportStore(storage);
    openTeamReportCard({ happened: "report two" });
    const p1 = buildReportPayload(defaultDraft({ happened: "report one" })).report;
    const p2 = buildReportPayload(getTeamReportSnapshot().activeCard!.draft);
    // Window A saves R1 and a cooldown entry to localStorage while Window B's card is open.
    storage.setItem(
      TEAM_REPORTS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        preference: "ask",
        offeredAtByProblem: { "job_failed:shared_day": t0 },
        sent: [{ version: 1, id: "rep_win_a", sentAtMs: t0, report: p1 }],
      }),
    );
    // Window B sends R2: both R1 and R2 must be preserved!
    const sent = await sendActiveTeamReport(p2.wire, p2.report, async () => ({ ok: true, id: "rep_win_b" }), t0 + 5000);
    expect(sent).toEqual({ ok: true, id: "rep_win_b" });
    const mergedIds = getTeamReportSnapshot().local.sent.map((c) => c.id);
    expect(mergedIds).toContain("rep_win_a");
    expect(mergedIds).toContain("rep_win_b");
    // Same-day cooldown written by Window A must also block Window B.
    closeTeamReportCard();
    expect(
      offerTeamReport({ trigger: "job_failed", problemKey: "job_failed:shared_day", chatKey: "buddy" }, t0 + 60_000),
    ).toBe(false);
  });

  it("fails closed on storage getItem/setItem errors (Finding B2)", () => {
    // 1. Throwing getItem fails closed to "never".
    const baseBroken = memoryStorage();
    const brokenRead: Storage = {
      get length() {
        return baseBroken.length;
      },
      clear: () => baseBroken.clear(),
      key: (i) => baseBroken.key(i),
      removeItem: (k) => baseBroken.removeItem(k),
      setItem: (k, v) => baseBroken.setItem(k, v),
      getItem: () => {
        throw new Error("SecurityError");
      },
    };
    resetTeamReportStore(brokenRead);
    expect(getTeamReportSnapshot().local.preference).toBe("never");

    // 2. Throwing setItem when switching to "never" STILL updates in-memory state and clears waiting offer/card.
    storage = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
    resetTeamReportStore(storage);
    expect(offerTeamReport({ trigger: "job_failed", problemKey: "job_failed:q", chatKey: "buddy" }, 1000)).toBe(true);
    const throwingWrite: Storage = {
      get length() {
        return storage.length;
      },
      clear: () => storage.clear(),
      key: (i) => storage.key(i),
      removeItem: (k) => storage.removeItem(k),
      getItem: (k) => storage.getItem(k),
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    Object.defineProperty(globalThis, "localStorage", { value: throwingWrite, configurable: true, writable: true });
    expect(setTeamReportPreference("never")).toBe(false);
    expect(getTeamReportSnapshot().local.preference).toBe("never");
    expect(getTeamReportSnapshot().waitingOffer).toBeNull();
    expect(openTeamReportCard()).toBe(false);
  });

  it("latches unsupportedVersion when another window writes v2 and preserves confirmed in-flight copies (Findings D3/D4)", async () => {
    const t0 = Date.UTC(2026, 11, 27, 7, 0, 0);
    // D3: Window starts in v1; another app writes v2 to localStorage.
    storage.setItem(TEAM_REPORTS_STORAGE_KEY, JSON.stringify({ version: 2, preference: "ask", offeredAtByProblem: {}, sent: [] }));
    syncTeamReportsFromStorage();
    expect(getTeamReportSnapshot().unsupportedVersion).toBe(true);
    expect(getTeamReportSnapshot().local.preference).toBe("never");
    // Subsequent writes must refuse and leave v2 untouched on disk.
    expect(setTeamReportPreference("ask")).toBe(false);
    expect(offerTeamReport({ trigger: "job_failed", problemKey: "job_failed:v2", chatKey: "buddy" }, t0)).toBe(false);
    expect(JSON.parse(storage.getItem(TEAM_REPORTS_STORAGE_KEY)!).version).toBe(2);

    // D4: In-flight transport confirms 201 after user switches to "never" -> copy is STILL saved while preference stays "never".
    storage.clear();
    resetTeamReportStore(storage);
    openTeamReportCard({ happened: "in-flight confirmed" });
    const payload = buildReportPayload(getTeamReportSnapshot().activeCard!.draft);
    let resolveTransport!: (r: { ok: true; id: string }) => void;
    const inflight = sendActiveTeamReport(
      payload.wire,
      payload.report,
      () => new Promise((res) => { resolveTransport = res; }),
      t0,
    );
    expect(setTeamReportPreference("never")).toBe(true);
    expect(getTeamReportSnapshot().activeCard).toBeNull();
    resolveTransport({ ok: true, id: "rep_inflight_ok" });
    expect(await inflight).toEqual({ ok: true, id: "rep_inflight_ok" });
    expect(getTeamReportSnapshot().local.preference).toBe("never");
    expect(getTeamReportSnapshot().activeCard).toBeNull();
    expect(getTeamReportSnapshot().local.sent.some((c) => c.id === "rep_inflight_ok")).toBe(true);
  });

  it("matches Never button wording to Settings and gives an honest preview note (Findings F3/F4)", () => {
    expect(DICT.en["trp.offer.never"]).toBe(DICT.en["trp.pref.never"]);
    expect(DICT.th["trp.offer.never"]).toBe(DICT.th["trp.pref.never"]);
    expect(DICT.en["trp.card.previewNote"]).toContain("review");
    expect(DICT.th["trp.card.previewNote"]).toContain("ตรวจ");
  });
});
