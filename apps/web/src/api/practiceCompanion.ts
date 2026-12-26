import type { WebAnswer, WebShop } from "./types";

/// The shop's lifelong conversation with Manut in practice mode (item 342; docs/pilot-api.md, "Chat", "The companion"):
/// segments kept as threads, `GET /v1/chat/companion`'s `{ current, earlier }`, a page of a segment as
/// `GET /v1/chat/threads/{id}` answers it, and a message with `thread: "companion"`, which rolls over into a new segment once
/// the live one cannot take two more messages. The API's segment holds 1,000 messages; practice's holds eight, so a person
/// practising sees a rollover after two messages and the thread reads on across it with no seam. No model is asked: Manut's
/// answer in practice is one fixed line that says so.
///
/// Only the shop's owner has the companion, as on the API: a helper's shop answers 403 `owner_only`.

/// How many messages a practice segment holds before the next exchange starts a new one.
export const PRACTICE_SEGMENT_MAX = 8;

const MINUTE = 60_000;

/// `seenAt` and `file` (item 343): a message sent in practice was let through by the pretend server at once, so it has a Seen; a
/// message practice starts with was never sent through it, so it has none, as a message kept before item 343 has none.
type Kept = { id: string; from: "owner" | "buddy"; text: string; at: number; seenAt?: number; file?: { name: string; chars: number } };
type Segment = { id: string; segment: number; continues?: string; createdAt: number; messages: Kept[] };

export type PracticeCompanion = {
  read(shop: string): WebAnswer;
  page(shop: string, id: string, page?: { before?: string; limit?: number }): WebAnswer;
  send(shop: string, text: string, file?: { name: string; text: string }, characterId?: string): WebAnswer;
  /// Read-only view of the practice segments and messages for in-memory practice search (item 348c).
  entries(shop: string): readonly { id: string; title: string; updatedAt: number; messages: readonly { id: string; text: string; at: number; fileName?: string }[] }[];
};

/// Manut's one answer in practice.
export const PRACTICE_ANSWER = "This is practice, so I answer with this one line. Once you sign in for real, I answer here, and anything public, costly or irreversible still asks you first.";

/// The words of the two segments a practice owner starts with, oldest first, with how many minutes before the sign-in each
/// was said. The owner's lines are in Thai, as a shop owner here writes; Manut's are in English, the app's words for now.
const FIRST: readonly [Kept["from"], string, number][] = [
  ["owner", "สวัสดี มนัส ช่วยดูยอดขายเดือนนี้ให้หน่อย", 3 * 24 * 60],
  ["buddy", "Sales this month are ฿48,250 from 41 orders, a little ahead of last month.", 3 * 24 * 60 - 1],
  ["owner", "ลูกค้าถามเรื่องส่งฟรีเยอะไหม", 3 * 24 * 60 - 10],
  ["buddy", "Nine customers asked about free delivery this week. Most asked after seeing the October post.", 3 * 24 * 60 - 11],
  ["owner", "โอเค เดี๋ยวคิดโปรใหม่", 3 * 24 * 60 - 20],
  ["buddy", "When you have one in mind, tell me and I will draft the post for you to approve.", 3 * 24 * 60 - 21],
  ["owner", "ขอบคุณนะ", 3 * 24 * 60 - 25],
  ["buddy", "Any time.", 3 * 24 * 60 - 26],
];
const SECOND: readonly [Kept["from"], string, number][] = [
  ["owner", "วันนี้มีอะไรต้องดูบ้าง", 50],
  ["buddy", "Two replies to customers and Ton's books for October wait for you. They are below, where they were asked.", 49],
  ["owner", "ส่งฟรีเมื่อซื้อครบ 500 บาท ใช้ได้ไหม", 15],
  ["buddy", "Yes. Somchai drafted the reply about it; it waits for your approval.", 14],
];

export function practiceCompanion(now: () => number, shops: readonly WebShop[]): PracticeCompanion {
  const signedInAt = now();
  const kept = (words: readonly [Kept["from"], string, number][]): Kept[] =>
    words.map(([from, text, ago], index) => ({ id: `m${index + 1}`, from, text, at: signedInAt - ago * MINUTE }));
  const byShop = new Map<string, Segment[]>();
  for (const shop of shops) {
    if (shop.role !== "owner") continue;
    const first: Segment = { id: "cht-practice-1", segment: 1, createdAt: signedInAt - FIRST[0]![2] * MINUTE, messages: kept(FIRST) };
    const second: Segment = { id: "cht-practice-2", segment: 2, continues: first.id, createdAt: signedInAt - SECOND[0]![2] * MINUTE,
      messages: kept(SECOND) };
    byShop.set(shop.id, [first, second]);
  }

  /// Who may use the companion: the owner of a shop the practice sign-in is in.
  function segmentsOf(shop: string): Segment[] | WebAnswer {
    const known = shops.find((one) => one.id === shop);
    if (!known) return { status: 401, body: { error: "session_ended", shop } };
    if (known.role !== "owner") return { status: 403, body: { error: "owner_only" } };
    return byShop.get(shop) ?? [];
  }

  function view(segment: Segment) {
    const updated = segment.messages.at(-1)?.at ?? segment.createdAt;
    return {
      id: segment.id,
      title: segment.messages[0]?.text.slice(0, 60) ?? "",
      createdAt: new Date(segment.createdAt).toISOString(),
      updatedAt: new Date(updated).toISOString(),
      messageCount: segment.messages.length,
      companion: true,
      segment: segment.segment,
      ...(segment.continues ? { continues: segment.continues } : {}),
    };
  }
  const message = (one: Kept) => ({ id: one.id, from: one.from, text: one.text, at: new Date(one.at).toISOString(),
    ...(one.from === "buddy" ? { stopReason: "end_turn" } : {}),
    ...(one.seenAt !== undefined ? { seenAt: new Date(one.seenAt).toISOString() } : {}),
    ...(one.file ? { file: one.file } : {}) });

  return {
    read(shop) {
      const segments = segmentsOf(shop);
      if (!Array.isArray(segments)) return segments;
      const newest = segments.toSorted((a, b) => b.segment - a.segment);
      return { status: 200, body: { current: newest[0] ? view(newest[0]) : null, earlier: newest.slice(1).map(view), canSend: true } };
    },

    page(shop, id, page) {
      const segments = segmentsOf(shop);
      if (!Array.isArray(segments)) return segments;
      const segment = segments.find((one) => one.id === id);
      if (!segment) return { status: 404, body: { error: "thread_not_found" } };
      const limit = page?.limit ?? 50;
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) return { status: 400, body: { error: "invalid_request" } };
      let end = segment.messages.length;
      if (page?.before !== undefined) {
        end = segment.messages.findIndex((one) => one.id === page.before);
        if (end < 0) return { status: 400, body: { error: "invalid_request" } };
      }
      const start = Math.max(0, end - limit);
      const messages = segment.messages.slice(start, end);
      return { status: 200, body: { thread: view(segment), messages: messages.map(message), next: start > 0 ? messages[0]!.id : null } };
    },

    send(shop, text, file, characterId) {
      const segments = segmentsOf(shop);
      if (!Array.isArray(segments)) return segments;
      if (characterId !== undefined && !/^ch-[a-z0-9-]{4,40}$/.test(characterId)) {
        return { status: 400, body: { error: "invalid_request" } };
      }
      const words = typeof text === "string" ? text.trim() : "";
      if (words === "") return { status: 400, body: { error: "invalid_text" } };
      if ([...words].length > 8000) return { status: 400, body: { error: "text_too_long", maxChars: 8000 } };
      // A file as the API takes one: a name and 1 to 20,000 characters of words (it masks them; practice keeps only the length).
      if (file && (file.name.trim() === "" || file.text.trim() === "")) return { status: 400, body: { error: "invalid_file" } };
      if (file && [...file.text].length > 20_000) return { status: 400, body: { error: "file_too_long", maxChars: 20_000 } };
      let live = segments.toSorted((a, b) => b.segment - a.segment)[0];
      // The rollover, as the API decides it at the commit: a live segment that cannot take both messages gives way to a new
      // one that continues it.
      if (!live || live.messages.length + 2 > PRACTICE_SEGMENT_MAX) {
        const next: Segment = { id: `cht-practice-${(live?.segment ?? 0) + 1}`, segment: (live?.segment ?? 0) + 1,
          ...(live ? { continues: live.id } : {}), createdAt: now(), messages: [] };
        segments.push(next);
        byShop.set(shop, segments);
        live = next;
      }
      const at = now();
      const mine: Kept = { id: `m${live.messages.length + 1}`, from: "owner", text: words, at, seenAt: at,
        ...(file ? { file: { name: file.name.trim(), chars: [...file.text].length } } : {}) };
      const answer: Kept = { id: `m${live.messages.length + 2}`, from: "buddy", text: PRACTICE_ANSWER, at: at + 1 };
      live.messages.push(mine, answer);
      return { status: 200, body: { thread: view(live), message: message(mine), answer: message(answer), costSatang: 0 } };
    },

    entries(shop) {
      const segments = byShop.get(shop) ?? [];
      return segments.map((segment) => ({
        id: segment.id,
        title: segment.messages[0]?.text.slice(0, 60) ?? "",
        updatedAt: segment.messages.at(-1)?.at ?? segment.createdAt,
        messages: segment.messages.map((m) => ({
          id: m.id,
          text: m.text,
          at: m.at,
          ...(m.file ? { fileName: m.file.name } : {}),
        })),
      }));
    },
  };
}
