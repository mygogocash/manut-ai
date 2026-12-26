import { createExecutionContext, runDurableObjectAlarm, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXPORT_SNAPSHOT_CHARS, HIDDEN, hideDetails, MAX_KEPT_SHARE_ASKS, MAX_LIVE_CHAT_LINKS, MAX_SHARE_ASKS, SHARE_ASK_KEPT_MS, SHARE_ASK_MS, SNAPSHOT_MESSAGES, wipeChatLinksTenant }
  from "../src/chat-link-store";
import { MAX_ANSWER_CHARS, MAX_TEXT_CHARS } from "../src/chat-store";
import { forgetChatLinkSwitch } from "../src/chat-links";
import { jobTaskId } from "../src/chat-jobs";
import worker, { type Env } from "../src/index";
import { tenantCall, tenantDelete, tenantExport, tenantStub } from "../src/tenant-data";
import { tenantSession } from "./authenticated-fixtures";
import { admin, auditEntries, bindings, joinHelper, linkedOwner, setFlags, setupShop, WEB, type Shop } from "./people-fixtures";
import { expectGrowthBelow, GROWTH_TIMEOUT_MS } from "./growth-check";

/// Chat links (chat-links.ts, chat-link-store.ts; docs/pilot-api.md, "Chat links"): the owner's routes with a shop's session and
/// a helper's, the switch, the copy made from the conversation the shop keeps (frozen, masked, details hidden by default),
/// unguessable links, expiry, stopping, deleting the conversation, export and wipe, and the public read's rate limit and its
/// promise to only read. Every session is minted through the real routes; conversations are kept through the shop's object
/// as chat.ts keeps them, so no model is called.

type Answer = { status: number; headers: Headers; body: Record<string, unknown> };
type Link = { id: string; thread: string; title: string; includeDetails: boolean; createdAt: number; expiresAt: number;
  opens: number; messages: number; url: string };

const source = () => `2001:db8:${crypto.randomUUID().replaceAll("-", "").slice(0, 24).match(/.{4}/g)!.join(":")}`;

async function send(path: string, init: RequestInit = {}, target: Env = bindings, ip = source()): Promise<Response> {
  const request = new Request(`https://api.manut.test${path}`, init);
  request.headers.set("cf-connecting-ip", ip);
  const context = createExecutionContext();
  const response = await worker.fetch(request, target, context);
  await waitOnExecutionContext(context);
  return response;
}

async function call(headers: { authorization?: string }, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await send(path, { method, headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, headers: response.headers, body: (await response.json()) as Record<string, unknown> };
}

type Ask = { id: string; kind: string; revision: number; expiresAt: number; options: { id: string; effect: string }[];
  detail: Record<string, unknown> };
const ask = (headers: { authorization?: string }, thread: string, includeDetails = false) =>
  call(headers, "POST", "/v1/chat-links/ask", { thread, includeDetails });
const decideAsk = (headers: { authorization?: string }, request: Pick<Ask, "id" | "revision">, approve: boolean) =>
  call(headers, "POST", "/v1/chat-links/ask/decision", { approval: request.id, seenRevision: request.revision, approve });
/// Makes a link the only way there is (item 331f): opens the ask, then says yes to it. A refused opening is answered as it
/// came, so a test of a refusal reads the same whichever step refused.
async function create(headers: { authorization?: string }, thread: string, includeDetails = false): Promise<Answer> {
  const opened = await ask(headers, thread, includeDetails);
  if (opened.status !== 200) return opened;
  return decideAsk(headers, opened.body.request as Ask, true);
}
const list = (headers: { authorization?: string }) => call(headers, "GET", "/v1/chat-links");
const stop = (headers: { authorization?: string }, id: string) => call(headers, "POST", "/v1/chat-links/stop", { id });

/// The public read a visitor's page makes, with the path a link names.
async function visit(url: string, init: RequestInit = {}, target: Env = bindings): Promise<Answer> {
  const key = new URL(url).pathname.replace(/^\/shared\//, "");
  const response = await send(`/v1/public/chats/${key}`, init, target);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

/// Keeps one exchange in `thread` (a new conversation when null), as chat.ts keeps it once the model answered.
async function keep(shop: Shop, owner: string, answer: string, thread: string | null = null,
  file?: { name: string; text: string }): Promise<string> {
  const now = Date.now();
  const kept = await tenantCall(bindings, shop.tenant, "/chat/commit", { method: "POST",
    headers: { "content-type": "application/json", "x-chat": "1" },
    body: JSON.stringify({ tenant: shop.tenant, thread, owner, sentAtMs: now, answer, stopReason: "end_turn", nowMs: now,
      ...(file ? { file } : {}) }) });
  expect(kept.status).toBe(200);
  return ((await kept.json()) as { thread: { id: string } }).thread.id;
}

async function ownedShop() {
  const shop = await setupShop();
  const owner = await linkedOwner(shop);
  return { shop, owner: owner.headers };
}

/// The headers every public answer must carry, written out here and not read from `PUBLIC_CHAT_HEADERS`, so a header lost
/// from that list fails the test (the sandbox among them).
function expectPublicHeaders(headers: Headers) {
  expect(headers.get("cache-control")).toBe("no-store");
  expect(headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(headers.get("referrer-policy")).toBe("no-referrer");
  expect(headers.get("x-content-type-options")).toBe("nosniff");
  expect(headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
}

/// What the shop's object keeps under chat link keys.
function storedKeys(shop: Shop): Promise<string[]> {
  return runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
    [...(await state.storage.list()).keys()].filter((key) => key.startsWith("chat-link")));
}

/// Moves a link's end into the past, as seven days going by would.
function expire(shop: Shop, id: string): Promise<void> {
  return runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
    const key = [...(await state.storage.list({ prefix: "chat-link:" })).keys()].find((k) => k.endsWith(id))!;
    const record = (await state.storage.get<Record<string, unknown>>(key))!;
    await state.storage.put(key, { ...record, expiresAt: Date.now() - 1 });
  });
}

/// Moves a link's end into the past by `ms` more than its time, as a long wait would, so its record is past its retention.
function age(shop: Shop, id: string, ms: number): Promise<void> {
  return runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
    const key = [...(await state.storage.list({ prefix: "chat-link:" })).keys()].find((k) => k.endsWith(id))!;
    const record = (await state.storage.get<Record<string, unknown>>(key))!;
    const past = Date.now() - ms;
    await state.storage.put(key, { ...record, expiresAt: past, ...(record.endedAt ? { endedAt: past } : {}) });
  });
}

beforeEach(async () => {
  forgetChatLinkSwitch();
  expect((await setFlags({ chatLinks: true })).status).toBe(200);
});

afterEach(async () => {
  expect((await setFlags({ chatLinks: false })).status).toBe(200);
  forgetChatLinkSwitch();
});

describe("hiding details", () => {
  it("takes amounts of money and the people things go to out of the words, and leaves the rest", () => {
    expect(hideDetails("Send ฿1,250.50 to somchai@example.com or 081-234-5678, LINE @northlight, account 123-4-56789-0"))
      .toBe(`Send ${HIDDEN} to ${HIDDEN} or ${HIDDEN}, LINE ${HIDDEN}, account ${HIDDEN}`);
    expect(hideDetails("โอน 500 บาท ให้ +66 81 234 5678")).toBe(`โอน ${HIDDEN} ให้ ${HIDDEN}`);
    // Thai digits are digits too: an amount or an account number written with them is hidden, and 500 still is.
    expect(hideDetails("โอน ๕๐๐ บาท")).toBe(`โอน ${HIDDEN}`);
    // A phone number in Thai digits, spaced or dashed, is hidden whole, and an ASCII one next to Thai letters still is.
    expect(hideDetails("โทร ๐๘๑ ๒๓๔ ๕๖๗๘ นะ")).toBe(`โทร ${HIDDEN} นะ`);
    expect(hideDetails("โทร ๐๘๑-๒๓๔-๕๖๗๘")).toBe(`โทร ${HIDDEN}`);
    expect(hideDetails("โทร 081 234 5678นะ")).toBe(`โทร ${HIDDEN}นะ`);
    expect(hideDetails("โอน ๑,๒๕๐.๕๐ บาท วันนี้")).toBe(`โอน ${HIDDEN} วันนี้`);
    expect(hideDetails("เลขบัญชี ๑๒๓๔๕๖๗๘๙๐")).toBe(`เลขบัญชี ${HIDDEN}`);
    expect(hideDetails("Pay ฿๕๐๐ now")).toBe(`Pay ${HIDDEN} now`);
    // Full-width digits, as a Japanese keyboard types them, are read like ASCII ones, in amounts, phones and long runs.
    expect(hideDetails("Pay ５００円 now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay １,２５０.５０ baht now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Call ０８１-２３４-５６７８ now")).toBe(`Call ${HIDDEN} now`);
    expect(hideDetails("Account １２３４５６７８９０")).toBe(`Account ${HIDDEN}`);
    // The full-width currency signs of the same keyboard (yen, dollar, pound, won) hide an amount before or after it.
    expect(hideDetails("Pay ￥５００ now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay ＄５００ now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay ￡５００ now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay ￦５００ now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay ５００￥ now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay ５００＄ now")).toBe(`Pay ${HIDDEN} now`);
    // A sign between the currency and the number does not keep the amount out of the mask.
    // A recipient right after an amount is still masked, and a long dotted run with no currency is read in linear time.
    expect(hideDetails("Send USD 500orders@example.com")).toBe(`Send ${HIDDEN}${HIDDEN}`);
    // An address only starts where its run starts, so the rest of a run an amount ends inside is read again for an address,
    // in every digit script (docs/decisions/maskline-mask-linear.md).
    expect(hideDetails("Send USD 500.orders@example.com")).toBe(`Send ${HIDDEN}${HIDDEN}`);
    expect(hideDetails("Send ฿๕๐๐.orders@example.com")).toBe(`Send ${HIDDEN}${HIDDEN}`);
    expect(hideDetails("Send ￥５００.orders@example.com")).toBe(`Send ${HIDDEN}${HIDDEN}`);
    expect(hideDetails("Send to ref1.orders@example.com")).toBe(`Send to ${HIDDEN}`);
    // Digits glued to the front of an address are part of its local part and go with it.
    expect(hideDetails("Send to 12345678.orders@example.com")).toBe(`Send to ${HIDDEN}`);
    expect(hideDetails("Send to ๑๒๓.orders@example.com")).toBe(`Send to ${HIDDEN}`);
    // Three shapes the old pattern left showing are hidden now: an address straight after an amount's digits, after its
    // currency word, and glued to the end of another address.
    expect(hideDetails("Send ฿500@example.com")).toBe(`Send ${HIDDEN}${HIDDEN}`);
    expect(hideDetails("Send 500 USDx.y@example.com")).toBe(`Send ${HIDDEN}${HIDDEN}`);
    expect(hideDetails("Send a@b.com-x@c.com")).toBe(`Send ${HIDDEN}${HIDDEN}`);
    // An address glued right after one the second read found is read too, while a domain follows (a review of #682 found
    // these shown in full; the old pattern hid them as an address or a handle).
    expect(hideDetails("@me@gmail.com1@corp.com")).toBe(`${HIDDEN}${HIDDEN}`);
    expect(hideDetails("Pay 500 baht@a.co.th2@b.com")).toBe(`Pay ${HIDDEN}${HIDDEN}`);
    expect(hideDetails("x500 USDref@shop.com9.me@gmail.com")).toBe(`x${HIDDEN}${HIDDEN}`);
    expect(hideDetails("@a.com@b.com1@c.com")).toBe(`${HIDDEN}${HIDDEN}`);
    // What follows a domain is hidden as far as a handle would run from its `@` (through `_`, digits and `-`).
    expect(hideDetails("Total 500 USD.@example.com1234567")).toBe(`Total ${HIDDEN}${HIDDEN}`);
    // U+0345 reads as a letter under the patterns' \`i\` flag: an address after it, or with it in the domain, stays hidden.
    for (const glued of ["฿5\u0345b@x.com", "Pay ฿500\u0345john.doe@gmail.com", "081 234 5678\u0345me@x.com", "฿5x@ex\u0345ample.com"]) {
      expect(hideDetails(glued)).not.toMatch(/@|x\.com|gmail|ample/);
    }
    expect(hideDetails("Total 500 baht.@example.com-backup")).toBe(`Total ${HIDDEN}${HIDDEN}`);
    expect(hideDetails("500 baht+@gmail.com_2")).toBe(`${HIDDEN}${HIDDEN}`);
    expect(hideDetails("@ab.@example.com_SECRET")).toBe(`${HIDDEN}${HIDDEN}`);
    // A detail that starts inside what the second read hid and runs past it is still found, where the old pattern found it
    // (a fuzz found `$` shown here, by a pass that went on from the end of a handle inside the hidden part).
    expect(hideDetails("฿5+@gmail.comme5$")).toBe(`${HIDDEN}${HIDDEN}${HIDDEN}`);
    expect(hideDetails("@9_@b.comTHB -5$")).toBe(`${HIDDEN}${HIDDEN} -${HIDDEN}`);
    expect(hideDetails("@ab@gmail.comUSD5234฿150USD5")).toBe(`${HIDDEN}${HIDDEN}${HIDDEN}${HIDDEN}`);
    // A space-joined group is not a start in the fast pass, but where its number has a currency after it the old pattern's
    // start there is tried too, so an amount there is hidden as before.
    expect(hideDetails("Call 0812345678 234 baht")).toBe(`Call ${HIDDEN} ${HIDDEN}`);
    expect(hideDetails("LINE @abc123 234 baht")).toBe(`LINE ${HIDDEN} ${HIDDEN}`);
    expect(hideDetails("Pay 1 234 567 baht")).toBe(`Pay ${HIDDEN}`);
    expect(hideDetails("Room 12 3456 789 baht")).toBe(`Room 12 ${HIDDEN}`);
    // A run with no domain after it keeps its words, and the next detail inside it is still hidden.
    expect(hideDetails("Ref USD 5.x12345678.y done")).toBe(`Ref ${HIDDEN}.x${HIDDEN}.y done`);
    expect(hideDetails("Pay 1.250,50 EUR now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("See.500 baht")).toBe(`See.${HIDDEN}`);
    // A run with no `@` after it is read once, not again from each place after a digit (docs/decisions/maskline-mask-linear.md):
    // growth stays near 4 for four times the input, and quadratic (about 16) fails. Each shape is one the old pattern read in
    // quadratic time: dots after digits, letters after digits, long digit runs inside one run, and digits grouped by each of
    // the three spaces a number may be grouped by.
    expectGrowthBelow(10, (n) => hideDetails("1.".repeat(n)), 20);
    expectGrowthBelow(10, (n) => hideDetails("a1".repeat(n)), 20);
    expectGrowthBelow(10, (n) => hideDetails("12345678.".repeat(n / 4)), 20);
    expectGrowthBelow(10, (n) => hideDetails("1" + " 234".repeat(n / 2)), 20);
    expectGrowthBelow(10, (n) => hideDetails("1" + "\u00a0234".repeat(n / 2)), 20);
    expectGrowthBelow(10, (n) => hideDetails("1" + "\u202f234".repeat(n / 2)), 20);
    // Addresses glued one after another are read on from each end, never again from the start.
    expectGrowthBelow(10, (n) => hideDetails("@me@gmail.com1".repeat(n / 7)), 20);
    // Where the old pattern's extra starts do find something (a run with a domain at its end, a number with a currency after
    // it), each is tried once and what it finds is passed over.
    expectGrowthBelow(10, (n) => hideDetails("1a".repeat(n) + "@x.com"), 20);
    expectGrowthBelow(10, (n) => hideDetails("1" + " 234".repeat(n / 2) + " baht"), 20);
    expectGrowthBelow(10, (n) => hideDetails("1" + " 012 345 678".repeat(n / 6) + " baht"), 20);
    expectGrowthBelow(10, (n) => hideDetails("฿5x@a.co_" + "5_".repeat(n) + "5$"), 20);
    expect(hideDetails("Balance THB +500")).toBe(`Balance ${HIDDEN}`);
    expect(hideDetails("Balance THB -500")).toBe(`Balance ${HIDDEN}`);
    expect(hideDetails("Balance THB −500")).toBe(`Balance ${HIDDEN}`);
    expect(hideDetails("Balance $ +12.50")).toBe(`Balance ${HIDDEN}`);
    expect(hideDetails("Pay 40 baht or THB 40 or 2,000 satang")).toBe(`Pay ${HIDDEN} or ${HIDDEN} or ${HIDDEN}`);
    expect(hideDetails("Open at 9, 3 dishes, table 12, on 5 Dec")).toBe("Open at 9, 3 dishes, table 12, on 5 Dec");
  }, GROWTH_TIMEOUT_MS);

  it("hides a negative amount written after its currency (CodeRabbit, 6 Dec 2026)", () => {
    expect(hideDetails("Balance THB -500")).toBe(`Balance ${HIDDEN}`);
    expect(hideDetails("Owed ฿ -1,250.50 today")).toBe(`Owed ${HIDDEN} today`);
  });

  it("hides an amount with several spaces between it and its currency", () => {
    expect(hideDetails("Pay ฿  1,250 now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay 500   baht now")).toBe(`Pay ${HIDDEN} now`);
  });

  it("hides euro, pound, yen and dollar signs after a number, and EUR before one", () => {
    expect(hideDetails("Pay 500 € now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay 500 $ now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay EUR 500 now")).toBe(`Pay ${HIDDEN} now`);
  });

  it("hides a space-grouped amount whole in both currency positions, and the standard won and other signs (CodeRabbit, 6 Dec 2026)", () => {
    for (const text of ["Budget EUR 12 500 today", "Budget 12 500 EUR today", "Budget 1 250 000 baht today",
      "Budget EUR 12 500 today", "Budget 12 500 EUR today", "Budget ฿๑๒ ๕๐๐ today"]) {
      const hidden = hideDetails(text);
      expect(hidden, text).toBe(`Budget ${HIDDEN} today`);
      expect(hidden, text).not.toMatch(/[\d๐-๙]/);
    }
    for (const sign of ["₩", "₹", "₫", "₱", "₽", "₪", "GBP ", "JPY ", "KRW "]) {
      expect(hideDetails(`Pay ${sign}500 now`), sign).toBe(`Pay ${HIDDEN} now`);
    }
    expect(hideDetails("Pay 500₩ now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay 500 GBP now")).toBe(`Pay ${HIDDEN} now`);
    // A space before a group of other than three digits does not join numbers, and a plain date stays.
    expect(hideDetails("EUR 12 5000 now")).toBe(`${HIDDEN} 5000 now`);
    expect(hideDetails("on 5 Dec, table 12 5")).toBe("on 5 Dec, table 12 5");
  });

  it("hides a whole amount written with a decimal comma or a decimal point, before or after its currency", () => {
    for (const text of ["Pay EUR 1.250,50 today", "Pay EUR 1,250.50 today", "Pay 1.250,50 EUR today", "Pay 1,250.50 EUR today",
      "Pay ฿๑.๒๕๐,๕๐ today"]) {
      const hidden = hideDetails(text);
      expect(hidden, text).toBe(`Pay ${HIDDEN} today`);
      expect(hidden, text).not.toMatch(/[\d๐-๙]/);
    }
    // A comma or a full stop that ends a sentence is not part of the number.
    expect(hideDetails("Pay THB 500, thanks.")).toBe(`Pay ${HIDDEN}, thanks.`);
  });

  it("hides an amount that follows a list comma, and still reads 1,250 as one amount", () => {
    expect(hideDetails("Pay 100 baht,500 baht")).toBe(`Pay ${HIDDEN},${HIDDEN}`);
    expect(hideDetails("Pay 1,250 baht")).toBe(`Pay ${HIDDEN}`);
  });

  it("hides a whole address even when it holds an amount-like piece", () => {
    expect(hideDetails("Send to somchai.500USD@example.com")).toBe(`Send to ${HIDDEN}`);
  });

  it("hides a phone number written with a parenthesized area code", () => {
    expect(hideDetails("Send to (081) 234-5678")).toBe(`Send to ${HIDDEN}`);
    expect(hideDetails("Send to (02) 123 4567 now")).toBe(`Send to ${HIDDEN} now`);
    expect(hideDetails("Send to 081-234-5678")).toBe(`Send to ${HIDDEN}`);
  });

  it("hides a long amount whole and not only the part a recipient pattern would take", () => {
    expect(hideDetails("Pay USD 12345678.90 now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Pay 12345678.90 baht now")).toBe(`Pay ${HIDDEN} now`);
    expect(hideDetails("Account 12345678 now")).toBe(`Account ${HIDDEN} now`);
  });

  it("still hides a long digit run that has decimals after it but no currency", () => {
    expect(hideDetails("Account 12345678.90 now")).not.toContain("12345678");
  });

  it("keeps hiding that run when it is read in the same pass as an amount", () => {
    expect(hideDetails("Account 12345678.90 and USD 5")).not.toContain("12345678");
  });

  it("reads a long run of digits or letters in one pass, not again from each character", () => {
    expectGrowthBelow(10, (n) => hideDetails("1".repeat(n) + " " + "a".repeat(n)), 20);
    expect(hideDetails("Pay 500 baht, mail user@example.com")).toBe(`Pay ${HIDDEN}, mail ${HIDDEN}`);
  }, GROWTH_TIMEOUT_MS);

  // `hideDetails` has no limit of its own: the thread store's are the bound on what reaches it (item 686b). The limits are read
  // from the store's constants, so a change to either moves this test with it.
  it("hides an amount at the last character of the longest answer and owner's text the store keeps, and the store refuses one more", async () => {
    const tail = " THB 500";
    const longest = (max: number) => "a".repeat(max - tail.length) + tail;
    const { shop, owner } = await ownedShop();
    const ownerText = longest(MAX_TEXT_CHARS);
    const answerText = longest(MAX_ANSWER_CHARS);
    expect([...ownerText]).toHaveLength(MAX_TEXT_CHARS);
    expect([...answerText]).toHaveLength(MAX_ANSWER_CHARS);
    const thread = await keep(shop, ownerText, answerText);
    const link = (await create(owner, thread)).body.link as Link;
    const messages = (await visit(link.url)).body.messages as { from: string; text: string }[];
    expect(messages.map((m) => m.from)).toEqual(["owner", "buddy"]);
    expect(messages[0]!.text).toBe(`${"a".repeat(MAX_TEXT_CHARS - tail.length)} ${HIDDEN}`);
    expect(messages[1]!.text).toBe(`${"a".repeat(MAX_ANSWER_CHARS - tail.length)} ${HIDDEN}`);

    // One past either limit is refused by the store, so it is never in the conversation a link copies.
    const commit = (text: string, answer: string) => tenantCall(bindings, shop.tenant, "/chat/commit", { method: "POST",
      headers: { "content-type": "application/json", "x-chat": "1" },
      body: JSON.stringify({ tenant: shop.tenant, thread, owner: text, sentAtMs: Date.now(), answer, stopReason: "end_turn",
        nowMs: Date.now() }) });
    expect((await commit("hello", `${answerText}5`)).status).toBe(400);
    expect((await commit(`${ownerText}5`, "ok")).status).toBe(400);
    const again = (await create(owner, thread)).body.link as Link;
    expect(again.messages).toBe(2);
    const copy = (await visit(again.url)).body.messages as { text: string }[];
    expect(copy).toHaveLength(2);
    expect(copy.map((m) => m.text)).toEqual(messages.map((m) => m.text));
  });
});

describe("the switch's default", () => {
  it("is off when no operator record and no CHAT_LINKS binding exist", async () => {
    // beforeEach turned the switch on through the operator's record; take that record away so only the default is left.
    await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), (_instance, state) => state.storage.delete("flags"));
    forgetChatLinkSwitch();
    expect((bindings as unknown as Record<string, unknown>).CHAT_LINKS).toBeUndefined();
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Our prices", "Somtam is 60 baht");
    const made = await ask(owner, thread);
    expect(made).toMatchObject({ status: 403, body: { error: "feature_disabled", feature: "chatLinks" } });
    expect(await storedKeys(shop)).toEqual([]);
  });
});

describe("making a link", () => {
  it("is refused feature_disabled while the switch is off, which it is by default, and stores nothing", async () => {
    expect((await setFlags({ chatLinks: false })).status).toBe(200);
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Our prices", "Somtam is 60 baht");
    expect(await create(owner, thread)).toMatchObject({ status: 403, body: { error: "feature_disabled", feature: "chatLinks" } });
    expect(await storedKeys(shop)).toEqual([]);
    // The list stays open, so a link made before can always be stopped.
    expect(await list(owner)).toMatchObject({ status: 200, body: { publishing: "feature_disabled", links: [] } });
  });

  it("copies the conversation as it is now, masked, with amounts and people hidden unless details are included", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Pay ฿1,250 to 081-234-5678", "Done. My key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
      null, { name: "prices.txt", text: "Somtam 60" });
    const made = await create(owner, thread);
    expect(made.status).toBe(200);
    expect(made.headers.get("cache-control")).toBe("no-store");
    const link = made.body.link as Link;
    expect(link).toMatchObject({ thread, includeDetails: false, opens: 0, messages: 2 });
    expect(link.expiresAt - link.createdAt).toBe(7 * 24 * 60 * 60 * 1000);
    // A later message never reaches the copy.
    await keep(shop, "Something later", "Later answer", thread);
    const seen = await visit(link.url);
    expect(seen.status).toBe(200);
    const messages = seen.body.messages as { from: string; text: string; file?: string }[];
    expect(messages.map((m) => m.from)).toEqual(["owner", "buddy"]);
    expect(messages[0]!.text).toBe(`Pay ${HIDDEN} to ${HIDDEN}`);
    expect(messages[1]!.text).not.toContain("sk-ant-api03");
    expect(messages[0]!.file).toBeUndefined();
    expect(JSON.stringify(seen.body)).not.toContain("Somtam 60");
    expect(JSON.stringify(seen.body)).not.toContain("Something later");

    const detailed = (await create(owner, thread, true)).body.link as Link;
    const full = (await visit(detailed.url)).body.messages as { text: string; file?: string }[];
    expect(full.map((m) => m.text).slice(0, 2)).toEqual(["Pay ฿1,250 to 081-234-5678", expect.not.stringContaining("sk-ant-api03")]);
    expect(full[0]!.file).toBe("prices.txt");
    expect(JSON.stringify(full)).not.toContain("Somtam 60");
    expect((await auditEntries(shop.tenant)).filter((e) => e.action === "chat.link_created")).toHaveLength(2);
  });

  it("copies the line that says who has a job by what it is and whose, and never by its task (item 383c1)", async () => {
    const { shop, owner } = await ownedShop();
    const requestId = `press-${crypto.randomUUID()}`;
    const taskId = await jobTaskId(shop.tenant, requestId);
    const kept = await tenantCall(bindings, shop.tenant, "/chat/jobs/keep", { method: "POST",
      headers: { "content-type": "application/json", "x-chat": "1" }, body: JSON.stringify({ tenant: shop.tenant, requestId, thread: null,
        owner: "Post that umbrellas are ฿250", job: { kind: "post", member: "pim", taskId }, nowMs: Date.now() }) });
    expect(kept.status).toBe(200);
    const { thread } = (await kept.json()) as { thread: { id: string } };
    for (const details of [false, true]) {
      const link = (await create(owner, thread.id, details)).body.link as Link;
      const seen = await visit(link.url);
      expect(seen.body.messages).toEqual([
        { from: "owner", text: `Post that umbrellas are ${details ? "฿250" : HIDDEN}`, at: expect.any(Number) },
        { from: "buddy", text: "", at: expect.any(Number), job: { kind: "post", member: "pim" } },
      ]);
      expect(JSON.stringify(seen.body)).not.toContain(taskId);
    }
    expect(JSON.stringify(await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      [...(await state.storage.list({ prefix: "chat-link" })).entries()]))).not.toContain(taskId);
  });

  it("copies nothing of why the app started no job for a message: that is between the owner and Manut (item 383c2)", async () => {
    const { shop, owner } = await ownedShop();
    const now = Date.now();
    const kept = await tenantCall(bindings, shop.tenant, "/chat/commit", { method: "POST",
      headers: { "content-type": "application/json", "x-chat": "1" }, body: JSON.stringify({ tenant: shop.tenant, thread: null,
        owner: "Answer the customer", sentAtMs: now, answer: "Which one?", stopReason: "end_turn", unstarted: { unclear: "customer", found: 2 }, nowMs: now }) });
    const { thread, message } = (await kept.json()) as { thread: { id: string }; message: object };
    expect(message).toMatchObject({ unstarted: { unclear: "customer", found: 2 } });
    for (const details of [false, true]) {
      const link = (await create(owner, thread.id, details)).body.link as Link;
      expect((await visit(link.url)).body.messages).toEqual([
        { from: "owner", text: "Answer the customer", at: expect.any(Number) },
        { from: "buddy", text: "Which one?", at: expect.any(Number) },
      ]);
    }
    expect(JSON.stringify(await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      [...(await state.storage.list({ prefix: "chat-link" })).entries()]))).not.toContain("unstarted");
  });

  it("makes a link that cannot be guessed and never names the title, and keeps only its secret's hash", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Christmas post", "A draft");
    const one = (await create(owner, thread)).body.link as Link;
    const two = (await create(owner, thread)).body.link as Link;
    for (const link of [one, two]) {
      expect(link.url).toMatch(new RegExp(`^${WEB}/shared/[A-Za-z0-9_-]{43}\\.[A-Za-z0-9_-]{32}$`));
      expect(link.url.toLowerCase()).not.toContain("christmas");
    }
    expect(one.url.split(".").pop()).not.toBe(two.url.split(".").pop());
    const secret = one.url.split(".").pop()!;
    const kept = await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      JSON.stringify([...(await state.storage.list()).entries()]));
    expect(kept).not.toContain(secret);
    // The list never carries a link: it is shown once, when it is made.
    expect(JSON.stringify((await list(owner)).body)).not.toContain(secret);
    // A wrong secret of the right shape opens nothing, and says no more than a link that never was.
    const guessed = await visit(one.url.replace(/\.[^.]+$/, `.${"A".repeat(32)}`));
    expect(guessed).toMatchObject({ status: 404, body: { error: "not_found" } });
  });

  it("refuses a conversation the shop does not have, a body with any other field, and more than the cap", async () => {
    const { shop, owner } = await ownedShop();
    expect(await create(owner, "cht-000000000-000-00000000")).toMatchObject({ status: 404, body: { error: "thread_not_found" } });
    expect(await call(owner, "POST", "/v1/chat-links/ask", { thread: "cht-000000000-000-00000000", includeDetails: false, tenant: "x" }))
      .toMatchObject({ status: 400 });
    expect(await call(owner, "POST", "/v1/chat-links/ask", { thread: "nope", includeDetails: false })).toMatchObject({ status: 400 });
    const thread = await keep(shop, "Hi", "Hello");
    for (let i = 0; i < MAX_LIVE_CHAT_LINKS; i++) expect((await create(owner, thread)).status).toBe(200);
    expect(await create(owner, thread)).toMatchObject({ status: 409, body: { error: "too_many", max: MAX_LIVE_CHAT_LINKS } });
  });

  it("lets a helper share only what they made: none of Buddy's conversations, and no other person's links", async () => {
    const { shop, owner } = await ownedShop();
    const helper = await joinHelper(shop);
    const thread = await keep(shop, "Hi", "Hello");
    expect(await create(helper.headers, thread)).toMatchObject({ status: 403, body: { error: "not_yours" } });
    const link = (await create(owner, thread)).body.link as Link;
    expect(await list(helper.headers)).toMatchObject({ status: 200, body: { links: [] } });
    expect(await stop(helper.headers, link.id)).toMatchObject({ status: 404, body: { error: "not_found" } });
    expect((await visit(link.url)).status).toBe(200);
  });
});

/// The ask in the shop's object, read as it is kept.
function storedAsk(shop: Shop, id: string): Promise<Record<string, unknown> | undefined> {
  return runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
    const key = [...(await state.storage.list({ prefix: "chat-link-ask:" })).keys()].find((k) => k.endsWith(id));
    return key ? state.storage.get<Record<string, unknown>>(key) : undefined;
  });
}

/// Moves an ask's expiry into the past, as ten minutes going by would.
function expireAsk(shop: Shop, id: string): Promise<void> {
  return runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
    const key = [...(await state.storage.list({ prefix: "chat-link-ask:" })).keys()].find((k) => k.endsWith(id))!;
    const stored = (await state.storage.get<{ record: { request: Record<string, unknown> } }>(key))!;
    await state.storage.put(key, { ...stored, record: { ...stored.record, request: { ...stored.record.request, expiresAt: Date.now() - 1 } } });
  });
}

const linksMade = async (shop: Shop) => (await auditEntries(shop.tenant)).filter((e) => e.action === "chat.link_created").length;

describe("the share ask (item 331f)", () => {
  it("refuses the old way: POST /v1/chat-links makes nothing, whatever it carries", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    for (const body of [{ thread, includeDetails: false }, { thread, includeDetails: false, approval: crypto.randomUUID() }, {}]) {
      const made = await call(owner, "POST", "/v1/chat-links", body);
      expect(made).toMatchObject({ status: 405, body: { error: "method_not_allowed" } });
      expect(made.headers.get("allow")).toBe("GET");
    }
    expect(await storedKeys(shop)).toEqual([]);
    expect(await linksMade(shop)).toBe(0);
  });

  it("names the exact conversation, what the link will show, who can open it and for how long, and makes nothing yet", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Pay ฿1,250 to 081-234-5678", "Done");
    const opened = await ask(owner, thread);
    expect(opened.status).toBe(200);
    expect(opened.headers.get("cache-control")).toBe("no-store");
    const request = opened.body.request as Ask;
    expect(request).toMatchObject({ kind: "public_post", revision: 1,
      options: [{ id: "share", effect: "approve" }, { id: "keep", effect: "decline" }] });
    expect(request.expiresAt - Date.now()).toBeGreaterThan(9 * 60 * 1000);
    expect(request.expiresAt - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
    expect(request.detail).toEqual({ action: "chat.link.create", tenant: shop.tenant, shopName: shop.name, threadId: thread,
      title: `Pay ${HIDDEN} to ${HIDDEN}`, messages: 2, includeDetails: false, access: "anyone_with_link", readOnly: true,
      linkLastsMs: 7 * 24 * 60 * 60 * 1000, copiesNewest: SNAPSHOT_MESSAGES });
    expect((await list(owner)).body.links).toEqual([]);
    expect(await linksMade(shop)).toBe(0);
    // With details, the ask shows the title the link will show: the words as they are.
    expect(((await ask(owner, thread, true)).body.request as Ask).detail.title).toBe("Pay ฿1,250 to 081-234-5678");
  });

  it("settles once: the yes makes one link, and a replayed yes or a later no is refused already_decided with its link", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    const made = await decideAsk(owner, request, true);
    expect(made).toMatchObject({ status: 200, body: { decision: { requestId: request.id, optionId: "share" } } });
    const link = made.body.link as Link;
    expect(link.url).toMatch(new RegExp(`^${WEB}/shared/`));
    expect(made.headers.get("cache-control")).toBe("no-store");
    expect(await decideAsk(owner, request, true)).toEqual(expect.objectContaining({ status: 409,
      body: { error: "already_decided", linkId: link.id } }));
    expect(await decideAsk(owner, request, false)).toMatchObject({ status: 409, body: { error: "already_decided", linkId: link.id } });
    expect((await list(owner)).body.links as Link[]).toHaveLength(1);
    expect(await linksMade(shop)).toBe(1);
    // The secret is not kept with the ask either: a replay cannot show the link again.
    expect(JSON.stringify(await storedAsk(shop, request.id))).not.toContain(link.url.split(".").pop()!);
  });

  it("makes one link when two yeses to the same ask race", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    const answers = await Promise.all([decideAsk(owner, request, true), decideAsk(owner, request, true)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(await linksMade(shop)).toBe(1);
  });

  it("writes a no and makes nothing, and a yes after it is refused", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    const declined = await decideAsk(owner, request, false);
    expect(declined).toMatchObject({ status: 200, body: { decision: { optionId: "keep" } } });
    expect(declined.body.link).toBeUndefined();
    expect(await decideAsk(owner, request, true)).toMatchObject({ status: 409, body: { error: "already_decided" } });
    expect((await decideAsk(owner, request, true)).body.linkId).toBeUndefined();
    expect(await linksMade(shop)).toBe(0);
  });

  it("refuses the next owner's yes to the last owner's ask, and leaves it undecided", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: shop.tenant })).status).toBe(200);
    const next = await linkedOwner(shop);
    expect(await decideAsk(next.headers, request, true)).toMatchObject({ status: 403, body: { error: "approval_owner_mismatch" } });
    expect(await linksMade(shop)).toBe(0);
    expect(((await storedAsk(shop, request.id))!.record as { status: string }).status).toBe("pending");
    // The next owner asks for themself, and their own yes makes the link.
    expect((await create(next.headers, thread)).status).toBe(200);
  });

  it("refuses a yes whose owner was unlinked while it was on its way, and makes nothing", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const waiting = new Promise<void>((resolve) => { reached = resolve; });
    // The decision waits at the shop's object's door until the unlink below has happened.
    const target = { ...bindings, TENANT: {
      idFromName: (name: string) => bindings.TENANT.idFromName(name),
      idFromString: (hex: string) => bindings.TENANT.idFromString(hex),
      get: (id: DurableObjectId) => {
        const stub = bindings.TENANT.get(id);
        return { fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const r = new Request(input, init);
          if (new URL(r.url).pathname === "/chat-links/ask/decision") { reached(); await gate; }
          return stub.fetch(r);
        } };
      },
    } } as unknown as Env;
    const pending = send("/v1/chat-links/ask/decision", { method: "POST",
      headers: { ...owner, "content-type": "application/json" },
      body: JSON.stringify({ approval: request.id, seenRevision: request.revision, approve: true }) }, target);
    await waiting;
    expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: shop.tenant })).status).toBe(200);
    release();
    const answered = await pending;
    expect(answered.status).toBe(403);
    expect(await answered.json()).toEqual({ error: "approval_owner_mismatch" });
    expect(await linksMade(shop)).toBe(0);
  });

  it("refuses the shop's own session a yes to an ask a linked owner opened", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    const own = await tenantSession(shop.tenant);
    expect(await decideAsk(own, request, true)).toMatchObject({ status: 403, body: { error: "approval_owner_mismatch" } });
    expect(await linksMade(shop)).toBe(0);
  });

  it("refuses a helper: they can neither ask to share Buddy's conversations nor settle the owner's ask", async () => {
    const { shop, owner } = await ownedShop();
    const helper = await joinHelper(shop);
    const thread = await keep(shop, "Hi", "Hello");
    expect(await ask(helper.headers, thread)).toMatchObject({ status: 403, body: { error: "not_yours" } });
    const request = (await ask(owner, thread)).body.request as Ask;
    expect(await decideAsk(helper.headers, request, true)).toMatchObject({ status: 403, body: { error: "not_yours" } });
    expect(((await storedAsk(shop, request.id))!.record as { status: string }).status).toBe("pending");
    expect(await linksMade(shop)).toBe(0);
  });

  it("refuses an expired ask 410, and an ask that never was 404, and makes nothing", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    await expireAsk(shop, request.id);
    expect(await decideAsk(owner, request, true)).toMatchObject({ status: 410, body: { error: "approval_expired" } });
    expect(await decideAsk(owner, { id: crypto.randomUUID(), revision: 1 }, true))
      .toMatchObject({ status: 404, body: { error: "approval_not_found" } });
    expect(await decideAsk(owner, { id: "not-an-ask", revision: 1 }, true)).toMatchObject({ status: 400 });
    expect(await linksMade(shop)).toBe(0);
  });

  it("refuses a revision the owner did not see", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    expect(await decideAsk(owner, { id: request.id, revision: 2 }, true)).toMatchObject({ status: 409, body: { error: "changed" } });
    expect(await linksMade(shop)).toBe(0);
  });

  it("leaves the ask waiting when its yes cannot make the link: the switch went off, or the conversation went", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    expect((await setFlags({ chatLinks: false })).status).toBe(200);
    forgetChatLinkSwitch();
    expect(await decideAsk(owner, request, true)).toMatchObject({ status: 403, body: { error: "feature_disabled" } });
    expect((await setFlags({ chatLinks: true })).status).toBe(200);
    const removal = (await call(owner, "POST", "/v1/chat/threads/removal", { id: thread, title: "Hi" })).body.request as Ask;
    await call(owner, "POST", "/v1/chat/threads/removal/decision", { approval: removal.id, seenRevision: 1, approve: true });
    expect((await call(owner, "POST", "/v1/chat/threads/remove", { id: thread, approval: removal.id })).status).toBe(200);
    expect(await decideAsk(owner, request, true)).toMatchObject({ status: 404, body: { error: "thread_not_found" } });
    const kept = (await storedAsk(shop, request.id))!.record as { status: string; request: { detail: { title: string } } };
    // The deletion took the conversation's words out of the ask, and the ask is still undecided.
    expect(kept).toMatchObject({ status: "pending", request: { detail: { title: "" } } });
    expect(await linksMade(shop)).toBe(0);
  });

  it("refuses an ask past MAX_SHARE_ASKS kept", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    for (let i = 0; i < MAX_SHARE_ASKS; i++) expect((await ask(owner, thread)).status).toBe(200);
    expect(await ask(owner, thread)).toMatchObject({ status: 409, body: { error: "too_many_asks", max: MAX_SHARE_ASKS } });
  });

  it("refuses a yes once messages were added after the ask, publishes nothing, and leaves the ask waiting (item 331g)", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    expect(request.detail.messages).toBe(2);
    await keep(shop, "Pay ฿1,250 to 081-234-5678", "Done", thread);
    expect(await decideAsk(owner, request, true)).toMatchObject({ status: 409, body: { error: "thread_changed" } });
    expect(await linksMade(shop)).toBe(0);
    expect((await list(owner)).body.links).toEqual([]);
    expect((await storedKeys(shop)).filter((key) => !key.startsWith("chat-link-ask:"))).toEqual([]);
    expect(((await storedAsk(shop, request.id))!.record as { status: string }).status).toBe("pending");
    // A new ask names the conversation as it is now, and its yes shares exactly that.
    const fresh = (await ask(owner, thread)).body.request as Ask;
    expect(fresh.detail.messages).toBe(4);
    expect((await decideAsk(owner, fresh, true)).status).toBe(200);
    expect(await linksMade(shop)).toBe(1);
  });

  it("does not clean up an expired link's copy when its yes is refused thread_changed (item 331g)", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const old = (await create(owner, thread)).body.link as Link;
    // Opening an ask sweeps too, so the link expires only after the ask is open.
    const request = (await ask(owner, thread)).body.request as Ask;
    await expire(shop, old.id);
    await keep(shop, "One more", "Reply", thread);
    const before = await storedKeys(shop);
    expect(before.some((key) => key.startsWith("chat-link-msg:"))).toBe(true);
    expect(await decideAsk(owner, request, true)).toMatchObject({ status: 409, body: { error: "thread_changed" } });
    // The refusal wrote nothing: the expired link's messages are still there for a later sweep to take.
    expect(await storedKeys(shop)).toEqual(before);
  });

  it("audits a no as it audits a yes, by the ask's and the conversation's ids only (item 331g)", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const request = (await ask(owner, thread)).body.request as Ask;
    expect((await decideAsk(owner, request, false)).status).toBe(200);
    const declined = (await auditEntries(shop.tenant)).filter((e) => e.action === "approval.decided");
    expect(declined).toHaveLength(1);
    expect(declined[0]).toMatchObject({ actor: { kind: "owner" }, subject: { requestId: request.id, threadId: thread },
      outcome: "declined" });
    expect(Object.keys(declined[0]!.subject).sort()).toEqual(["requestId", "threadId"]);
    // A replayed no is refused and audits nothing more.
    expect((await decideAsk(owner, request, false)).status).toBe(409);
    expect((await auditEntries(shop.tenant)).filter((e) => e.action === "approval.decided")).toHaveLength(1);
  });

  it("counts only waiting asks against MAX_SHARE_ASKS, and still answers a settled one already_decided (item 331g)", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const asks: Ask[] = [];
    for (let i = 0; i < MAX_SHARE_ASKS; i++) asks.push((await ask(owner, thread)).body.request as Ask);
    expect(await ask(owner, thread)).toMatchObject({ status: 409, body: { error: "too_many_asks" } });
    // One answered and one expired free two places; neither is waiting any more.
    expect((await decideAsk(owner, asks[0]!, false)).status).toBe(200);
    await expireAsk(shop, asks[1]!.id);
    expect((await ask(owner, thread)).status).toBe(200);
    expect((await ask(owner, thread)).status).toBe(200);
    expect(await ask(owner, thread)).toMatchObject({ status: 409, body: { error: "too_many_asks", max: MAX_SHARE_ASKS } });
    expect(await decideAsk(owner, asks[0]!, true)).toMatchObject({ status: 409, body: { error: "already_decided" } });
    expect(await decideAsk(owner, asks[1]!, true)).toMatchObject({ status: 410, body: { error: "approval_expired" } });
  });

  it("keeps at most MAX_KEPT_SHARE_ASKS, dropping the settled ones that expire first and never a waiting one (item 331g)", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const waiting = (await ask(owner, thread)).body.request as Ask;
    const settled = (await ask(owner, thread)).body.request as Ask;
    expect((await decideAsk(owner, settled, false)).status).toBe(200);
    // Fill the store to the limit with copies of the settled ask, each expiring a little later than the one before, so the
    // original settled ask is the first to go.
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      const key = [...(await state.storage.list({ prefix: "chat-link-ask:" })).keys()].find((k) => k.endsWith(settled.id))!;
      const stored = (await state.storage.get<{ record: { request: { expiresAt: number } } }>(key))!;
      const prefix = key.slice(0, key.length - settled.id.length);
      for (let i = 0; i < MAX_KEPT_SHARE_ASKS - 2; i++) {
        await state.storage.put(`${prefix}copy-${i}`, { ...stored, record: { ...stored.record,
          request: { ...stored.record.request, expiresAt: stored.record.request.expiresAt + 1 + i } } });
      }
    });
    const countAsks = async () => (await storedKeys(shop)).filter((key) => key.startsWith("chat-link-ask:")).length;
    expect(await countAsks()).toBe(MAX_KEPT_SHARE_ASKS);
    expect((await ask(owner, thread)).status).toBe(200);
    expect(await countAsks()).toBe(MAX_KEPT_SHARE_ASKS);
    expect(await storedAsk(shop, settled.id)).toBeUndefined();
    expect(await storedAsk(shop, waiting.id)).toBeDefined();
    // The dropped ask's replay still makes nothing; the waiting one can still be answered.
    expect(await decideAsk(owner, settled, true)).toMatchObject({ status: 404, body: { error: "approval_not_found" } });
    expect((await decideAsk(owner, waiting, true)).status).toBe(200);
    expect(await linksMade(shop)).toBe(1);
  });

  it("sweeps an ask past its kept time by the shop's alarm, with no new ask, and keeps one still inside it", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const stub = tenantStub(bindings, shop.tenant);
    const before = Date.now();
    const opened = (await ask(owner, thread)).body.request as Ask;
    // The alarm is set for the ask's kept time, so it comes back without anyone opening another ask.
    const armed = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
    expect(armed).not.toBeNull();
    expect(armed!).toBeGreaterThanOrEqual(before + SHARE_ASK_MS + SHARE_ASK_KEPT_MS);
    const runAlarm = async () => {
      await runInDurableObject(stub, (_instance, state) => state.storage.setAlarm(Date.now() + 60_000));
      await runDurableObjectAlarm(stub);
    };
    // Expired but inside its kept time: a replayed decision still finds it.
    await expireAsk(shop, opened.id);
    await runAlarm();
    expect(await storedAsk(shop, opened.id)).toBeDefined();
    // Past it: gone, with its chat title.
    await runInDurableObject(stub, async (_instance, state) => {
      const key = [...(await state.storage.list({ prefix: "chat-link-ask:" })).keys()][0]!;
      const stored = (await state.storage.get<{ record: { request: Record<string, unknown> } }>(key))!;
      await state.storage.put(key, { ...stored, record: { ...stored.record, request: { ...stored.record.request, expiresAt: Date.now() - SHARE_ASK_KEPT_MS - 1 } } });
    });
    await runAlarm();
    expect(await storedAsk(shop, opened.id)).toBeUndefined();
  });

  it("wipes the asks with the shop", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    await ask(owner, thread);
    await runInDurableObject(tenantStub(bindings, shop.tenant), (_instance, state) => wipeChatLinksTenant(state.storage, shop.tenant));
    expect(await storedKeys(shop)).toEqual([]);
  });
});

describe("when a link stops", () => {
  it("lists open links with their opens, and stops one so it says it was switched off", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const link = (await create(owner, thread)).body.link as Link;
    await visit(link.url);
    await visit(link.url);
    expect((await list(owner)).body.links).toMatchObject([{ id: link.id, opens: 2, title: "Hi" }]);
    expect(await stop(owner, link.id)).toMatchObject({ status: 200, body: { id: link.id } });
    expect(await visit(link.url)).toMatchObject({ status: 410, body: { error: "switched_off" } });
    expect((await list(owner)).body.links).toEqual([]);
    expect(await stop(owner, link.id)).toMatchObject({ status: 404 });
    expect((await storedKeys(shop)).filter((k) => k.startsWith("chat-link-msg:"))).toEqual([]);
    expect((await auditEntries(shop.tenant)).filter((e) => e.action === "chat.link_stopped")).toHaveLength(1);
  });

  it("says a link expired after seven days, and takes its copy away", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const link = (await create(owner, thread)).body.link as Link;
    await expire(shop, link.id);
    expect(await visit(link.url)).toMatchObject({ status: 410, body: { error: "expired" } });
    expect((await storedKeys(shop)).filter((k) => k.startsWith("chat-link-msg:"))).toEqual([]);
    expect((await list(owner)).body.links).toEqual([]);
  });

  it("switches a conversation's links off when the conversation is deleted", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const other = await keep(shop, "Other", "Answer");
    const link = (await create(owner, thread)).body.link as Link;
    const kept = (await create(owner, other)).body.link as Link;
    const opened = await call(owner, "POST", "/v1/chat/threads/removal", { id: thread, title: "Hi" });
    const request = opened.body.request as { id: string; revision: number };
    expect((await call(owner, "POST", "/v1/chat/threads/removal/decision",
      { approval: request.id, seenRevision: request.revision, approve: true })).status).toBe(200);
    expect((await call(owner, "POST", "/v1/chat/threads/remove", { id: thread, approval: request.id })).status).toBe(200);
    expect(await visit(link.url)).toMatchObject({ status: 410, body: { error: "switched_off" } });
    expect((await visit(kept.url)).status).toBe(200);
  });

  it("takes the copy of an expired link away when its conversation is deleted before any sweep", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const link = (await create(owner, thread)).body.link as Link;
    await expire(shop, link.id);
    const opened = await call(owner, "POST", "/v1/chat/threads/removal", { id: thread, title: "Hi" });
    const request = opened.body.request as { id: string; revision: number };
    await call(owner, "POST", "/v1/chat/threads/removal/decision",
      { approval: request.id, seenRevision: request.revision, approve: true });
    expect((await call(owner, "POST", "/v1/chat/threads/remove", { id: thread, approval: request.id })).status).toBe(200);
    expect((await storedKeys(shop)).filter((k) => k.startsWith("chat-link-msg:"))).toEqual([]);
    // It stays an expired link, not a deleted one: nothing was switched off by hand.
    expect(await visit(link.url)).toMatchObject({ status: 410, body: { error: "expired" } });
  });

  it("hides an amount whose currency word the title's cut removed", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "a".repeat(55) + " 500 baht", "Done");
    const hidden = (await create(owner, thread, false)).body.link as Link;
    expect(hidden.title).not.toMatch(/500/);
    expect(hidden.title.endsWith("…")).toBe(true);
  });

  it("hides the front of an address the title's cut left behind", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "a".repeat(51) + " somchai.orders@example.com", "Done");
    const hidden = (await create(owner, thread, false)).body.link as Link;
    expect(hidden.title).not.toContain("somchai");
    expect(hidden.title.endsWith("…")).toBe(true);
    expect((await visit(hidden.url)).body.title).not.toContain("somchai");
    // A Thai title is cut with no space to drop, and keeps its words.
    const thai = await keep(shop, "ก".repeat(70), "Done");
    expect(((await create(owner, thai, false)).body.link as Link).title).toBe("ก".repeat(59) + "…");
  });

  it("drops a cut word that mixes ASCII with another script, so no part of an address shows", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "a".repeat(51) + " yamada山田@example.com", "Done");
    const hidden = (await create(owner, thread, false)).body.link as Link;
    expect(hidden.title).not.toContain("yamada");
    expect(hidden.title.endsWith("…")).toBe(true);
  });

  it("hides amounts and recipients in the title too when details are not included", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Pay ฿1,250 to 081-234-5678", "Done");
    const hidden = (await create(owner, thread, false)).body.link as Link;
    expect(hidden.title).not.toMatch(/1,250|081-234-5678/);
    expect(hidden.title).toContain(HIDDEN);
    const shown = (await create(owner, thread, true)).body.link as Link;
    expect(shown.title).toContain("1,250");
    expect((await visit(hidden.url)).body.title).not.toMatch(/1,250|081-234-5678/);
  });
});

describe("tombstone retention on the public read", () => {
  it("answers 404 and removes the record and its way in once an ended link is past its retention, with no owner visit", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const stopped = (await create(owner, thread)).body.link as Link;
    const expired = (await create(owner, thread)).body.link as Link;
    expect((await stop(owner, stopped.id)).status).toBe(200);
    await expire(shop, expired.id);
    expect(await visit(stopped.url)).toMatchObject({ status: 410, body: { error: "switched_off" } });
    expect(await visit(expired.url)).toMatchObject({ status: 410, body: { error: "expired" } });
    const month = 30 * 24 * 60 * 60 * 1000;
    await age(shop, stopped.id, month + 1000);
    await age(shop, expired.id, month + 1000);
    expect((await visit(stopped.url)).status).toBe(404);
    expect((await visit(expired.url)).status).toBe(404);
    // Every record and every hash lookup is gone, not only those whose key ends in a link's id (a lookup's key ends in a hash).
    expect((await storedKeys(shop)).filter((k) => k.startsWith("chat-link:") || k.startsWith("chat-link-key:"))).toEqual([]);
  });
});

describe("the public read", () => {
  it("needs no sign-in, carries headers that keep it out of caches and indexes, and holds nothing that can act", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const link = (await create(owner, thread)).body.link as Link;
    const seen = await visit(link.url);
    expect(seen.status).toBe(200);
    expectPublicHeaders(seen.headers);
    expect(seen.headers.get("set-cookie")).toBeNull();
    expect(Object.keys(seen.body).sort()).toEqual(["createdAt", "cut", "expiresAt", "messages", "title"]);
    // No id of the shop, the conversation or the link is in it, so nothing on the page can name anything to change.
    expect(JSON.stringify(seen.body)).not.toContain(thread);
    expect(JSON.stringify(seen.body)).not.toContain(link.id);
    expect(JSON.stringify(seen.body)).not.toContain(shop.tenant);
    // Every other method is refused, and changes nothing.
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      expect((await visit(link.url, { method, body: "{}", headers: { "content-type": "application/json" } })).status, method).toBe(405);
    }
    expect((await list(owner)).body.links).toMatchObject([{ id: link.id, opens: 1 }]);
    // While the switch is off, every link is the same 404 as one that never was.
    expect((await setFlags({ chatLinks: false })).status).toBe(200);
    forgetChatLinkSwitch();
    expect(await visit(link.url)).toMatchObject({ status: 404, body: { error: "not_found" } });
    expect(await visit(`${WEB}/shared/not-a-link`)).toMatchObject({ status: 404 });
  });

  it("counts every request against the artifact page's own limit, per source address, before any object", async () => {
    const keys: string[] = [];
    let objects = 0;
    const limited = {
      ...bindings,
      ARTIFACT_READ_LIMITER: { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: false }; } },
      TENANT: { ...bindings.TENANT, idFromString: () => { objects++; throw new Error("not reached"); },
        get: () => { objects++; throw new Error("not reached"); } },
    } as unknown as Env;
    const answer = await send(`/v1/public/chats/${"A".repeat(43)}.${"B".repeat(32)}`, {}, limited, "203.0.113.9");
    expect(answer.status).toBe(429);
    expect(await answer.json()).toEqual({ error: "rate_limited" });
    // Its denial is a public answer too: kept out of caches and indexes, with its retry-after kept.
    expectPublicHeaders(answer.headers);
    expect(answer.headers.get("retry-after")).toBe("60");
    expect(keys).toEqual(["203.0.113.9"]);
    expect(objects).toBe(0);
  });
});

describe("export and deletion", () => {
  it("puts every copy in the tenant export without the link, and wipes every record with the shop", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const link = (await create(owner, thread)).body.link as Link;
    const exported = await tenantExport(bindings, shop.tenant);
    const body = (await exported.json()) as { chatLinks: { id: string; snapshot: { text: string }[] }[] };
    expect(body.chatLinks).toMatchObject([{ id: link.id, snapshot: [{ text: "Hi" }, { text: "Hello" }] }]);
    expect(JSON.stringify(body)).not.toContain(link.url.split(".").pop()!);
    expect((await tenantDelete(bindings, shop.tenant)).status).toBe(200);
    expect(await storedKeys(shop)).toEqual([]);
    expect((await visit(link.url)).status).toBe(404);
  });
});

describe("export applies time and stays bounded", () => {
  type Exported = { chatLinks: { id: string; snapshot: unknown[]; snapshotOmitted?: boolean }[] };

  it("exports no messages for an expired link nobody has opened, and nothing for one past its retention", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    const expired = (await create(owner, thread)).body.link as Link;
    const old = (await create(owner, thread)).body.link as Link;
    await expire(shop, expired.id);
    await age(shop, old.id, 31 * 24 * 60 * 60 * 1000);
    const body = (await (await tenantExport(bindings, shop.tenant)).json()) as Exported;
    expect(body.chatLinks).toMatchObject([{ id: expired.id, snapshot: [] }]);
    expect((await storedKeys(shop)).filter((k) => k.startsWith("chat-link-msg:"))).toEqual([]);
  });

  it("leaves out the copies that would pass the budget, newest kept, and says so", async () => {
    const { shop, owner } = await ownedShop();
    let thread: string | null = null;
    for (let i = 0; i < 30; i++) thread = await keep(shop, "q".repeat(8000), "a".repeat(32000), thread);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(((await create(owner, thread!)).body.link as Link).id);
    const body = (await (await tenantExport(bindings, shop.tenant)).json()) as Exported;
    expect(body.chatLinks.map((link) => link.id)).toEqual(ids);
    const kept = body.chatLinks.filter((link) => !link.snapshotOmitted);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(5);
    expect(kept.length * 30 * 40000).toBeLessThanOrEqual(EXPORT_SNAPSHOT_CHARS);
    // The oldest copies are the ones left out, and each still names itself.
    expect(body.chatLinks.slice(0, 5 - kept.length).every((link) => link.snapshotOmitted && link.snapshot.length === 0)).toBe(true);
  }, 60_000);

  it("wipes a link that committed while an earlier pass was deleting", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    await create(owner, thread);
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      await wipeChatLinksTenant(state.storage, shop.tenant);
    });
    expect(await storedKeys(shop)).toEqual([]);
  });

  it("repeats the wipe for a link that commits after the first pass has listed its records", async () => {
    const { shop, owner } = await ownedShop();
    const thread = await keep(shop, "Hi", "Hello");
    await create(owner, thread);
    const late = (await create(owner, thread)).body.link as Link;
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      const kv = state.storage.kv;
      // The second link is taken out of storage and put back by the first message delete, as a create that was already
      // running would commit it: after the first pass found its records and before the second looks.
      const lateEntries = [...kv.list({ prefix: "chat-link" })].filter(([key]) => key.includes(late.id) || key.startsWith("chat-link-key:"));
      const lateRecord = lateEntries.find(([key]) => key.startsWith("chat-link:") && key.endsWith(late.id))!;
      const lateOnes = [...lateEntries.filter(([key]) => key.includes(late.id)),
        ...lateEntries.filter(([key]) => key.startsWith("chat-link-key:") && (kv.get(key) as { id: string }).id === late.id)];
      expect(lateRecord).toBeDefined();
      for (const [key] of lateOnes) kv.delete(key);
      let committed = false;
      const slow = new Proxy(state.storage, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (prop === "delete") {
            return async (...args: unknown[]) => {
              if (!committed) {
                committed = true;
                for (const [key, entry] of lateOnes) kv.put(key, entry);
              }
              return (target.delete as (...a: unknown[]) => Promise<unknown>)(...args);
            };
          }
          return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
      await wipeChatLinksTenant(slow, shop.tenant);
      expect(committed).toBe(true);
    });
    expect(await storedKeys(shop)).toEqual([]);
  });
});
