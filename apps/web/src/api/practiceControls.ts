import { encodeDecision, encodeRequest, grantAllowance, InMemoryApprovalStore, revokeAllowance, type ApprovalOption, type StandingAllowance } from "@manut/approval-core";
import { draftFromPreset, isCharacterId, MAX_CHARACTERS_PER_WORKSPACE, validateCharacter, type CharacterProfile } from "@manut/character-agents";
import { textRefusal, type Fact } from "@manut/shop-memory";
import { practiceSites } from "./practiceSites";
import type { WebAnswer, WebShop, WebShopCall } from "./types";

/// The Scheduled, Customize and Budget controls in practice mode (item 344a): a routine list, what the team remembers and this
/// month's budget for each practice workspace, answered as the API's `/v1/web/*` routes answer them (docs/pilot-api.md), so the
/// controls cannot tell practice from the real thing. Two rules are the real ones, not copies: a night allowance is
/// approval-core's `grantAllowance` and `revokeAllowance`, and forgetting a fact is a request in approval-core's own store, opened
/// by step 1, settled once by step 2 (only the owner), and consumed once by step 3, so a Keep, an expired ask or a second Forget is
/// refused exactly as the API refuses it.
///
/// Only the practice owner's workspace has any of it. The practice helper's session is refused `owner_only` on every route,
/// and on the budget too, since no owner has let that helper see sales. Money is whole satang.

const MINUTE = 60_000;
const OPTIONS: readonly ApprovalOption[] = [
  { id: "remove", label: "Forget", effect: "approve" },
  { id: "keep", label: "Keep", effect: "decline" },
];
const ROUTINE_OPTIONS: readonly ApprovalOption[] = [
  { id: "remove", label: "Remove routine", effect: "approve" },
  { id: "keep", label: "Keep", effect: "decline" },
];

type Routine = {
  id: string;
  name: string;
  action: "brief" | "draft" | "reply" | "send" | "pay" | "delete";
  trigger: { kind: "daily"; at: string } | { kind: "window"; from: string; to: string } | { kind: "weekly"; weekdays: number[]; at: string };
  timeZone: string;
  asksFirst: boolean;
  member: "nam" | "ton" | "pim";
  when: string;
  paused: boolean;
  createdAt: string;
  allowance?: StandingAllowance;
};

const refusal = (status: number, error: string): WebAnswer => ({ status, body: { error } });

function seedRoutines(at: number): Routine[] {
  const createdAt = new Date(at - 7 * 24 * 60 * MINUTE).toISOString();
  return [
    { id: "practice-rt-brief", name: "Morning summary", action: "brief", trigger: { kind: "daily", at: "08:00" }, timeZone: "Asia/Bangkok",
      asksFirst: false, member: "ton", when: "Every day at 08:00", paused: false, createdAt },
    { id: "practice-rt-night", name: "Night order replies", action: "reply", trigger: { kind: "window", from: "21:00", to: "08:00" },
      timeZone: "Asia/Bangkok", asksFirst: true, member: "nam", when: "Every night from 21:00 to 08:00", paused: false, createdAt },
    { id: "practice-rt-books", name: "Monthly books", action: "draft", trigger: { kind: "weekly", weekdays: [1], at: "09:00" },
      timeZone: "Asia/Bangkok", asksFirst: false, member: "ton", when: "Every Monday at 09:00", paused: true, createdAt },
  ];
}

function seedFacts(at: number): Fact[] {
  const day = 24 * 60 * MINUTE;
  return [
    { id: "f1", text: "We close on the first Monday of every month.", status: "confirmed", createdAt: at - 9 * day, updatedAt: at - 9 * day, source: { kind: "owner" } },
    { id: "f2", text: "Free delivery above 500 baht inside Chiang Mai.", status: "confirmed", createdAt: at - 5 * day, updatedAt: at - 5 * day,
      source: { kind: "orders", days: 30 } },
    { id: "f3", text: "Customers like replies that start with their name.", status: "waiting", createdAt: at - day, updatedAt: at - day,
      source: { kind: "edits", count: 4 } },
  ];
}

const iso = (ms: number) => new Date(ms).toISOString();

/// One practice world's shop controls. `now` is the clock the world was made on.
export function practiceControls(shops: readonly WebShop[], now: () => number): (call: WebShopCall) => Promise<WebAnswer> {
  const ownerShop = shops.find((s) => s.role === "owner");
  const routines = new Map<string, Routine[]>();
  const facts = new Map<string, Fact[]>();
  const characters = new Map<string, CharacterProfile[]>();
  const forgotten = new Map<string, number>();
  const store = new InMemoryApprovalStore({ now });
  const sites = practiceSites(now);
  /// Which fact each forget request names, and whether its single use is spent.
  /// `expiresAt` is the deadline the ask was opened with: a store record that was decided in time may be read after it, so the
  /// removal itself checks it again.
  const asks = new Map<string, { shop: string; fact: string; text: string; spent: boolean; expiresAt: number }>();
  /// The same for a routine's removal, which the API runs through the same three steps (`/v1/web/routines/removal`).
  const routineAsks = new Map<string, { shop: string; routine: string; name: string; spent: boolean; expiresAt: number }>();
  let routineAsked = 0;
  let asked = 0;
  let remembered = 0;
  let allowed = 0;
  if (ownerShop) {
    const at = now();
    routines.set(ownerShop.id, seedRoutines(at));
    facts.set(ownerShop.id, seedFacts(at));
    const seeded: CharacterProfile[] = [];
    for (const presetId of ["sales_closer", "content_creator"] as const) {
      const checked = validateCharacter({ ...draftFromPreset(presetId), id: `ch-preset-${presetId}` }, at);
      if (checked.ok) seeded.push(checked.character);
    }
    characters.set(ownerShop.id, seeded);
  }

  const view = (r: Routine) => {
    const night = r.allowance && r.allowance.revokedAt === undefined ? r.allowance : null;
    return {
      id: r.id, name: r.name, action: r.action, trigger: r.trigger, timeZone: r.timeZone, asksFirst: r.asksFirst, member: r.member,
      when: r.when, paused: r.paused, next: r.paused ? null : iso(now() + 60 * MINUTE), createdAt: r.createdAt, lastRun: null,
      allowance: night ? { id: night.id, scope: night.scope, from: night.window.from, to: night.window.to, timeZone: night.window.timeZone, grantedAt: iso(night.grantedAt) } : null,
      allowable: r.action === "reply" && r.trigger.kind === "window" && r.trigger.from > r.trigger.to,
    };
  };

  return async (call) => {
    const shop = shops.find((s) => s.id === call.shop);
    if (!shop || !shop.you) return refusal(401, "session_ended");
    // A helper is refused every owner route, and the budget too: no owner here has let this helper see sales.
    if (shop.role !== "owner") return refusal(403, "owner_only");
    const fields = call.fields ?? {};
    const list = routines.get(shop.id) ?? [];
    const known = facts.get(shop.id) ?? [];
    const named = (key: string) => (typeof fields[key] === "string" ? (fields[key]) : "");
    switch (call.route) {
      case "GET /v1/web/routines":
        return { status: 200, body: { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "ton", "pim"] }, routines: list.map(view), questions: [] } };
      case "POST /v1/web/routines/pause":
      case "POST /v1/web/routines/resume": {
        const routine = list.find((r) => r.id === named("routineId"));
        if (!routine) return refusal(404, "not_found");
        routine.paused = call.route.endsWith("/pause");
        return { status: 200, body: { routine: view(routine) } };
      }
      case "POST /v1/web/routines/removal": {
        const routine = list.find((r) => r.id === named("routineId"));
        if (!routine) return refusal(404, "not_found");
        if (routine.name !== named("name")) return refusal(409, "routine_changed");
        const id = `practice-routine-removal-${++routineAsked}`;
        // Both are read before the await: the ask names what the owner was shown, whatever happens while it opens.
        const { id: routineId, name } = routine;
        const expiresAt = now() + 10 * MINUTE;
        const opened = await store.open({ id, kind: "command", options: ROUTINE_OPTIONS, expiresAt,
          detail: { action: "routine.remove", tenant: shop.id, shopName: shop.name, routineId, name } });
        if (!opened.ok) return refusal(409, "approval_mismatch");
        routineAsks.set(id, { shop: shop.id, routine: routineId, name, spent: false, expiresAt });
        return { status: 200, body: { request: encodeRequest(opened.request) } };
      }
      case "POST /v1/web/routines/removal/decision": {
        const ask = routineAsks.get(named("approval"));
        if (!ask || ask.shop !== shop.id) return refusal(404, "approval_not_found");
        const result = await store.decide({ requestId: named("approval"), optionId: fields.approve === true ? "remove" : "keep",
          seenRevision: typeof fields.seenRevision === "number" ? fields.seenRevision : 0, decidedBy: shop.you, role: shop.role }, { running: {} });
        if (result.ok) return { status: 200, body: { decision: encodeDecision(result.decision) } };
        return refusal(result.refused === "expired" ? 410 : 409, result.refused);
      }
      case "POST /v1/web/routines/remove": {
        // As the API: exactly the routine and the approval, and a yes that was settled for this routine, in time, and unused.
        const ask = routineAsks.get(named("approval"));
        if (!ask || ask.shop !== shop.id) return refusal(404, "approval_not_found");
        const at = list.findIndex((r) => r.id === named("routineId"));
        if (at < 0) return refusal(404, "not_found");
        if (ask.routine !== list[at]!.id) return refusal(409, "approval_mismatch");
        if (list[at]!.name !== ask.name) return refusal(409, "routine_changed");
        const record = await store.get(named("approval"));
        if (!record || record.status !== "decided") return refusal(409, "approval_required");
        if (record.decision.optionId !== "remove") return refusal(409, "approval_declined");
        if (ask.spent) return refusal(409, "approval_consumed");
        if (now() >= ask.expiresAt) return refusal(410, "approval_expired");
        ask.spent = true;
        // The list is read again here, as the forget does, so a removal that overlapped this one is not undone.
        const current = routines.get(shop.id) ?? [];
        routines.set(shop.id, current.filter((r) => r.id !== ask.routine));
        return { status: 200, body: { removed: ask.routine } };
      }
      case "POST /v1/web/routines/allowance": {
        const routine = list.find((r) => r.id === named("routineId"));
        if (!routine) return refusal(404, "not_found");
        if (fields.scope !== "order_status_reply") return refusal(400, "invalid_request");
        const granted = grantAllowance({ id: `practice-allow-${++allowed}`, routine: { id: routine.id, action: routine.action, timeZone: routine.timeZone, trigger: routine.trigger },
          role: shop.role, grantedBy: shop.you, now: now() });
        if (!granted.ok) return refusal(409, granted.refused);
        routine.allowance = granted.allowance;
        return { status: 200, body: { routine: view(routine) } };
      }
      case "POST /v1/web/routines/allowance/revoke": {
        const routine = list.find((r) => r.id === named("routineId"));
        if (!routine) return refusal(404, "not_found");
        if (routine.allowance) routine.allowance = revokeAllowance(routine.allowance, now());
        return { status: 200, body: { routine: view(routine) } };
      }
      case "GET /v1/web/memory":
        return { status: 200, body: { tenant: shop.id, facts: known, forgottenCount: forgotten.get(shop.id) ?? 0 } };
      case "POST /v1/web/memory/remember": {
        // What a fact's words may be is shop-memory's own rule, not a copy: the length, and words that look like they hold a
        // password, a card number or a full ID number, refused by what they looked like (item 364).
        const refused = textRefusal(named("text"));
        if (refused) return refusal(400, refused);
        const text = named("text").trim();
        const same = known.find((f) => f.text === text);
        // As shop-memory's remember does: the owner saying words that only wait for their OK confirms that fact; only a
        // fact already confirmed is `already_known`.
        if (same?.status === "waiting") {
          same.status = "confirmed";
          same.updatedAt = now();
          return { status: 200, body: same };
        }
        if (same) return refusal(409, "already_known");
        // A counter of its own, never the list's length: a forget in between shrinks the list, and the next fact would
        // take the id of one that is still there.
        const fact: Fact = { id: `f${10 + ++remembered}`, text, status: "confirmed", createdAt: now(), updatedAt: now(), source: { kind: "owner" } };
        known.push(fact);
        facts.set(shop.id, known);
        return { status: 200, body: fact };
      }
      case "POST /v1/web/memory/confirm":
      case "POST /v1/web/memory/correct": {
        const fact = known.find((f) => f.id === named("id"));
        if (!fact) return refusal(404, "not_found");
        if (call.route.endsWith("/correct")) {
          const refused = textRefusal(named("text"));
          if (refused) return refusal(400, refused);
          const text = named("text").trim();
          fact.text = text;
          fact.correctedAt = now();
        }
        fact.status = "confirmed";
        fact.updatedAt = now();
        return { status: 200, body: fact };
      }
      case "POST /v1/web/memory/removal": {
        const fact = known.find((f) => f.id === named("id"));
        if (!fact) return refusal(404, "not_found");
        if (fact.text !== named("text")) return refusal(409, "fact_changed");
        const id = `practice-forget-${++asked}`;
        // The fact object is edited in place by a correction, so what the owner was shown is read before the await: a
        // correction while the ask opens must make the approval fail the forget check (`fact_changed`), not be recorded.
        const { id: factId, text } = fact;
        const expiresAt = now() + 10 * MINUTE;
        const opened = await store.open({ id, kind: "command", options: OPTIONS, expiresAt,
          detail: { action: "memory.forget", tenant: shop.id, shopName: shop.name, factId, text } });
        if (!opened.ok) return refusal(409, "approval_mismatch");
        asks.set(id, { shop: shop.id, fact: factId, text, spent: false, expiresAt });
        return { status: 200, body: { request: encodeRequest(opened.request) } };
      }
      case "POST /v1/web/memory/removal/decision": {
        const ask = asks.get(named("approval"));
        if (!ask || ask.shop !== shop.id) return refusal(404, "approval_not_found");
        const result = await store.decide({ requestId: named("approval"), optionId: fields.approve === true ? "remove" : "keep",
          seenRevision: typeof fields.seenRevision === "number" ? fields.seenRevision : 0, decidedBy: shop.you, role: shop.role }, { running: {} });
        if (result.ok) return { status: 200, body: { decision: encodeDecision(result.decision) } };
        return refusal(result.refused === "expired" ? 410 : 409, result.refused);
      }
      case "POST /v1/web/memory/forget": {
        const ask = asks.get(named("approval"));
        const fact = known.find((f) => f.id === named("id"));
        if (!ask || ask.shop !== shop.id) return refusal(404, "approval_not_found");
        if (!fact || ask.fact !== fact.id) return refusal(409, "approval_mismatch");
        // The approval named this text; a correction since then makes it a different fact, as removal also refuses.
        if (fact.text !== ask.text) return refusal(409, "fact_changed");
        const record = await store.get(named("approval"));
        if (!record || record.status !== "decided") return refusal(409, "approval_required");
        if (record.decision.optionId !== "remove") return refusal(409, "approval_declined");
        if (ask.spent) return refusal(409, "approval_consumed");
        // A decision made in time can be read after the deadline: the removal checks the ask's own expiry again.
        if (now() >= ask.expiresAt) return refusal(410, "approval_expired");
        ask.spent = true;
        // The list is read again here, after the awaits: another forget may have changed it meanwhile, and writing back the
        // copy read at the top would bring its fact back.
        facts.set(shop.id, (facts.get(shop.id) ?? []).filter((f) => f.id !== fact.id));
        forgotten.set(shop.id, (forgotten.get(shop.id) ?? 0) + 1);
        return { status: 200, body: { id: fact.id } };
      }
      case "GET /v1/web/budget":
        return { status: 200, body: { month: "2026-12", capSatang: 50_000, spentSatang: 18_725, heldSatang: 1_200, remainingSatang: 30_075 } };
      case "GET /v1/web/team/characters":
        return { status: 200, body: { characters: [...(characters.get(shop.id) ?? [])] } };
      case "POST /v1/web/team/characters": {
        const checked = validateCharacter(fields.character, now());
        if (!checked.ok) return refusal(400, checked.reason);
        const current = characters.get(shop.id) ?? [];
        const index = current.findIndex((c) => c.id === checked.character.id);
        let next: CharacterProfile[];
        if (index === -1) {
          if (current.length >= MAX_CHARACTERS_PER_WORKSPACE) {
            return { status: 409, body: { error: "character_limit", limit: MAX_CHARACTERS_PER_WORKSPACE } };
          }
          next = [...current, checked.character];
        } else {
          next = current.map((c, i) => (i === index ? checked.character : c));
        }
        characters.set(shop.id, next);
        return { status: 200, body: { character: checked.character, characters: next } };
      }
      case "POST /v1/web/team/characters/delete": {
        const id = fields.id;
        if (!isCharacterId(id)) return refusal(400, "invalid_id");
        const current = characters.get(shop.id) ?? [];
        if (!current.some((c) => c.id === id)) return refusal(404, "not_found");
        const next = current.filter((c) => c.id !== id);
        characters.set(shop.id, next);
        return { status: 200, body: { characters: next } };
      }
      // Sites and Data controls (item 344b), for the owner's workspace only.
      default:
        return shop.id === ownerShop?.id ? sites({ ...shop, you: shop.you }, call) : refusal(404, "not_found");
    }
  };
}
