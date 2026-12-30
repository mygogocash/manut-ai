import { describe, expect, it } from "vitest";
import { decodeHistoryEntries, decodeHistoryEntry, isHistoryMessage, isHistoryUnknownWhat } from "@manut/agent-events";
import { CHAT_MODEL, chatRoute, messageViewToHistoryEntry } from "../src/chat";
import { standInProvider } from "../src/model-provider";
import { bindings, linkedOwner, setupShop, shopConsents } from "./people-fixtures";

describe("API chat HistoryEntryV1 mapping on the way out (item 400)", () => {
  it("maps owner, buddy, cut, refusal, and job-only MessageViews without changing storage", () => {
    const chatId = "cht-000000001-abc-12345678";
    const ownerWire = messageViewToHistoryEntry(chatId, {
      id: "m1",
      from: "owner",
      text: "How are sales?",
      at: "2026-12-27T03:00:00.000Z",
    });
    const owner = decodeHistoryEntry(ownerWire);
    expect(owner).toEqual({
      v: 1,
      id: `${chatId}/m1`,
      chat: chatId,
      seq: 1,
      at: Date.parse("2026-12-27T03:00:00.000Z"),
      place: "cloud",
      by: { kind: "owner" },
      what: { type: "message", text: "How are sales?" },
    });

    const answerWire = messageViewToHistoryEntry(
      chatId,
      {
        id: "m2",
        from: "buddy",
        text: "Steady today.",
        at: "2026-12-27T03:00:05.000Z",
        stopReason: "max_tokens",
      },
      CHAT_MODEL,
    );
    const answer = decodeHistoryEntry(answerWire);
    expect(answer).toEqual({
      v: 1,
      id: `${chatId}/m2`,
      chat: chatId,
      seq: 2,
      at: Date.parse("2026-12-27T03:00:05.000Z"),
      place: "cloud",
      by: { kind: "member", id: "buddy" },
      what: { type: "message", text: "Steady today.", ended: "cut" },
      model: { road: "manut", maker: "anthropic", name: CHAT_MODEL },
    });

    const refusalWire = messageViewToHistoryEntry(chatId, {
      id: "m3",
      from: "buddy",
      text: "",
      at: "2026-12-27T03:00:10.000Z",
      stopReason: "refusal",
    });
    const refusal = decodeHistoryEntry(refusalWire);
    expect(refusal && isHistoryMessage(refusal) ? refusal.what.ended : undefined).toBe("failed");

    const jobWire = messageViewToHistoryEntry(chatId, {
      id: "m4",
      from: "buddy",
      text: "",
      at: "2026-12-27T03:00:15.000Z",
      job: { kind: "price_sheet", member: "ton", taskId: "tsk-1" },
    });
    const job = decodeHistoryEntry(jobWire);
    expect(job).toBeDefined();
    expect(job && isHistoryUnknownWhat(job.what)).toBe(true);
    expect(job?.what.type).toBe("job");
  });

  it("returns valid HistoryEntryV1 entries on POST /v1/chat/messages and GET /v1/chat/threads/:id", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);
    const flags = async () => ({ buddyChat: true });
    const provider = standInProvider();

    const postReq = new Request("https://api.manut.test/v1/chat/messages", {
      method: "POST",
      headers: { ...owner.headers, "content-type": "application/json" },
      body: JSON.stringify({ text: "Good morning" }),
    });
    const postRes = await chatRoute(postReq, new URL(postReq.url), bindings, flags, { provider });
    expect(postRes?.status).toBe(200);
    const sentBody = await postRes!.json<{ thread: { id: string }; entries: unknown[] }>();
    const sentEntries = decodeHistoryEntries(sentBody.entries);
    expect(sentEntries).toBeDefined();
    expect(sentEntries).toHaveLength(2);
    expect(sentEntries![0]!.by).toEqual({ kind: "owner" });
    expect(sentEntries![0]!.place).toBe("cloud");
    expect(sentEntries![1]!.by).toEqual({ kind: "member", id: "buddy" });
    expect(sentEntries![1]!.model).toEqual({ road: "manut", maker: "anthropic", name: CHAT_MODEL });

    const getReq = new Request(`https://api.manut.test/v1/chat/threads/${encodeURIComponent(sentBody.thread.id)}`, {
      method: "GET",
      headers: owner.headers,
    });
    const getRes = await chatRoute(getReq, new URL(getReq.url), bindings, flags);
    expect(getRes?.status).toBe(200);
    const readBody = await getRes!.json<{ entries: unknown[]; messages: unknown[] }>();
    const pageEntries = decodeHistoryEntries(readBody.entries);
    expect(pageEntries).toBeDefined();
    expect(pageEntries).toHaveLength(2);
    expect(pageEntries!.map((e) => [e.seq, e.by.kind, isHistoryMessage(e) ? e.what.text : ""])).toEqual([
      [1, "owner", "Good morning"],
      [2, "member", expect.any(String)],
    ]);
  });
});
