import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ROSTER, MEMBER_IDS, ownerOf } from "@manut/member-grants";
import {
  CHAT_JOB_KINDS,
  JOB_ICONS,
  JOB_KINDS,
  MAX_CAP_SATANG,
  MAX_MAY,
  MAX_MESSAGE_ID,
  MAX_TOPIC,
  SHOP_JOBS,
  canStartFrom,
  canStartFromChat,
  chatJobFromWords,
  chatJobKindsOf,
  isJobKind,
  jobIconsOf,
  jobInputOf,
  jobKindsOf,
  knownCapabilities,
  makeJobSheet,
  parseJob,
  parseJobSheet,
  type ChatJobKind,
  type JobKind,
  type JobRegister,
} from "../src/index";

const TEST_ACTORS = ["operator", "owner", "helper", "worker", "outpost", "system"] as const;
type TestActor = (typeof TEST_ACTORS)[number];
const isTestActor = (value: unknown): value is TestActor =>
  typeof value === "string" && (TEST_ACTORS as readonly string[]).includes(value);

describe("SHOP_JOBS register invariants", () => {
  it("lists the six kinds of today with their exact capabilities, limits, outputs, start surfaces, icons, and places", () => {
    expect(JOB_KINDS).toEqual(["reply", "post", "page", "price_sheet", "daily_summary", "books_sheet"]);
    expect(SHOP_JOBS).toEqual({
      reply: {
        input: "messageId",
        capability: "reply_customers",
        maxOutputTokens: 600,
        makes: "draft",
        startedFrom: ["chat", "admin", "routine"],
        icon: "msg",
        place: "api",
      },
      post: {
        input: "topic",
        capability: "draft_posts",
        maxOutputTokens: 1200,
        makes: "draft",
        startedFrom: ["chat", "admin", "routine"],
        icon: "post",
        place: "api",
      },
      page: {
        input: "topic",
        capability: "draft_posts",
        maxOutputTokens: 4000,
        makes: "file",
        startedFrom: ["chat", "admin"],
        icon: "post",
        place: "api",
      },
      price_sheet: {
        input: "topic",
        capability: "draft_books",
        maxOutputTokens: 4000,
        makes: "rows",
        startedFrom: ["chat", "admin"],
        icon: "money",
        place: "api",
      },
      daily_summary: {
        input: "none",
        capability: "draft_books",
        maxOutputTokens: 600,
        makes: "draft",
        startedFrom: ["chat", "admin", "routine"],
        icon: "money",
        place: "api",
      },
      books_sheet: {
        input: "month",
        capability: "append_books",
        maxOutputTokens: 0,
        makes: "rows",
        startedFrom: ["admin", "google"],
        icon: "money",
        place: "api",
      },
    });
  });

  it("keeps books_sheet out of chat-startable kinds and preserves chat classifier order", () => {
    expect(CHAT_JOB_KINDS).toEqual(["reply", "post", "page", "price_sheet", "daily_summary"]);
    expect(canStartFromChat("books_sheet")).toBe(false);
    expect(canStartFrom("books_sheet", "admin")).toBe(true);
    expect(canStartFrom("books_sheet", "google")).toBe(true);
    expect(canStartFrom("books_sheet", "routine")).toBe(false);
    for (const kind of CHAT_JOB_KINDS) expect(canStartFromChat(kind)).toBe(true);
  });

  it("uses only capability ids already in packages/member-grants and resolves every member through the roster", () => {
    const caps = knownCapabilities(DEFAULT_ROSTER);
    const owners: Record<JobKind, string | undefined> = {
      reply: ownerOf(DEFAULT_ROSTER, SHOP_JOBS.reply.capability)?.id,
      post: ownerOf(DEFAULT_ROSTER, SHOP_JOBS.post.capability)?.id,
      page: ownerOf(DEFAULT_ROSTER, SHOP_JOBS.page.capability)?.id,
      price_sheet: ownerOf(DEFAULT_ROSTER, SHOP_JOBS.price_sheet.capability)?.id,
      daily_summary: ownerOf(DEFAULT_ROSTER, SHOP_JOBS.daily_summary.capability)?.id,
      books_sheet: ownerOf(DEFAULT_ROSTER, SHOP_JOBS.books_sheet.capability)?.id,
    };
    for (const kind of JOB_KINDS) {
      expect(caps.has(SHOP_JOBS[kind].capability), `${kind} capability must exist in DEFAULT_ROSTER`).toBe(true);
    }
    expect(owners).toEqual({
      reply: "nam",
      post: "pim",
      page: "pim",
      price_sheet: "ton",
      daily_summary: "ton",
      books_sheet: "ton",
    });
  });

  it("never names any team member in the register source", () => {
    const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
    for (const file of readdirSync(srcDir).filter((name) => name.endsWith(".ts"))) {
      const code = readFileSync(join(srcDir, file), "utf8").replace(/\/\/.*$/gm, "");
      for (const member of MEMBER_IDS) {
        expect(code, `${file} must not name member "${member}"`).not.toMatch(new RegExp(`["'\`]${member}["'\`]`));
      }
    }
  });

  it("derives the desktop activity icon map directly from the register", () => {
    expect(JOB_ICONS).toEqual({
      reply: "msg",
      post: "post",
      page: "post",
      price_sheet: "money",
      daily_summary: "money",
      books_sheet: "money",
    });
    expect(isJobKind("toString")).toBe(false);
    expect(isJobKind("constructor")).toBe(false);
    expect(isJobKind("__proto__")).toBe(false);
  });
});

describe("parseJob on recorded inputs for the six kinds", () => {
  it("matches the previous answers on valid inputs and normalizes trimmed topics", () => {
    const longestThai = "ก".repeat(MAX_TOPIC);
    const longestMsgId = "m".repeat(MAX_MESSAGE_ID);
    const cases: [unknown, unknown][] = [
      [{ kind: "reply", messageId: "msg-1" }, { kind: "reply", messageId: "msg-1" }],
      [{ kind: "reply", messageId: longestMsgId }, { kind: "reply", messageId: longestMsgId }],
      [{ kind: "post", topic: "  spring sale  " }, { kind: "post", topic: "spring sale" }],
      [{ kind: "page", topic: longestThai }, { kind: "page", topic: longestThai }],
      [{ kind: "price_sheet", topic: "candles" }, { kind: "price_sheet", topic: "candles" }],
      [{ kind: "daily_summary" }, { kind: "daily_summary" }],
      [{ kind: "books_sheet", month: "2026-01" }, { kind: "books_sheet", month: "2026-01" }],
      [{ kind: "books_sheet", month: "2026-12" }, { kind: "books_sheet", month: "2026-12" }],
    ];
    for (const [input, expected] of cases) {
      expect(parseJob(input)).toEqual(expected);
    }
  });

  it("refuses malformed, over-limit, extra-field, control-only, and prototype-named inputs", () => {
    const refused: unknown[] = [
      null,
      undefined,
      "post",
      [],
      {},
      { kind: "unknown" },
      { kind: "toString" },
      { kind: "constructor" },
      { kind: "reply" },
      { kind: "reply", messageId: "" },
      { kind: "reply", messageId: "m".repeat(MAX_MESSAGE_ID + 1) },
      { kind: "reply", messageId: "m1", extra: true },
      { kind: "post" },
      { kind: "post", topic: "" },
      { kind: "post", topic: "   \n\t " },
      { kind: "post", topic: "\u0000\u001f\u007f" },
      { kind: "post", topic: "ก".repeat(MAX_TOPIC + 1) },
      { kind: "page", topic: "hours", extra: 1 },
      { kind: "price_sheet", topic: 123 },
      { kind: "daily_summary", topic: "yesterday" },
      { kind: "daily_summary", extra: undefined },
      { kind: "books_sheet" },
      { kind: "books_sheet", month: "2026-00" },
      { kind: "books_sheet", month: "2026-13" },
      { kind: "books_sheet", month: "26-11" },
      { kind: "books_sheet", month: "2026-11", extra: true },
    ];
    for (const input of refused) {
      expect(parseJob(input), JSON.stringify(input)).toBeNull();
    }
  });

  it("builds non-reply chat jobs from words using the register's input shape", () => {
    expect(chatJobFromWords("daily_summary", "yesterday's sales")).toEqual({ kind: "daily_summary" });
    expect(chatJobFromWords("post", "  new menu  ")).toEqual({ kind: "post", topic: "new menu" });
    expect(chatJobFromWords("page", "store hours")).toEqual({ kind: "page", topic: "store hours" });
    expect(chatJobFromWords("price_sheet", "candles")).toEqual({ kind: "price_sheet", topic: "candles" });
    expect(chatJobFromWords("reply", "answer Ploy")).toBeNull();
    expect(chatJobFromWords("books_sheet" as ChatJobKind, "2026-11")).toBeNull();
  });
});

describe("JobSheetV1 creation and strict validation", () => {
  it("creates and round-trips a JobSheetV1 for each of the six kinds", () => {
    const jobs = [
      { kind: "reply", messageId: "msg-42" },
      { kind: "post", topic: "  spring sale  " },
      { kind: "page", topic: "store hours" },
      { kind: "price_sheet", topic: "candles" },
      { kind: "daily_summary" },
      { kind: "books_sheet", month: "2026-11" },
    ] as const;

    for (const job of jobs) {
      const sheet = makeJobSheet(job, { askedBy: "owner", capSatang: job.kind === "post" ? MAX_CAP_SATANG : null });
      expect(sheet).toEqual({
        v: 1,
        kind: job.kind,
        input: jobInputOf(parseJob(job)!),
        makes: SHOP_JOBS[job.kind].makes,
        may: [SHOP_JOBS[job.kind].capability],
        capSatang: job.kind === "post" ? MAX_CAP_SATANG : null,
        place: "api",
        askedBy: "owner",
      });
      expect(parseJobSheet(sheet, isTestActor)).toEqual(sheet);
    }
  });

  it("refuses newer or unknown versions, extra fields, widened capabilities, mismatched place, __proto__, floats, and invalid actors", () => {
    const valid = makeJobSheet({ kind: "post", topic: "new menu" }, { askedBy: "operator" });
    const withOwnProto = JSON.parse(
      `{"__proto__":{"polluted":true},"v":1,"kind":"post","input":{"topic":"ok"},"makes":"draft","may":["draft_posts"],"capSatang":null,"place":"api","askedBy":"operator"}`,
    ) as unknown;
    const withInputProto = JSON.parse(
      `{"v":1,"kind":"post","input":{"__proto__":{"polluted":true},"topic":"ok"},"makes":"draft","may":["draft_posts"],"capSatang":null,"place":"api","askedBy":"operator"}`,
    ) as unknown;
    const bad: [string, unknown][] = [
      ["newer version v2", { ...valid, v: 2 }],
      ["version 0", { ...valid, v: 0 }],
      ["string version", { ...valid, v: "1" }],
      ["extra field", { ...valid, extra: 1 }],
      ["own __proto__ on sheet", withOwnProto],
      ["own __proto__ on input", withInputProto],
      ["missing askedBy", { v: 1, kind: "post", input: { topic: "x" }, makes: "draft", may: ["draft_posts"], capSatang: null, place: "api" }],
      ["unknown kind", { ...valid, kind: "refund" }],
      ["mismatched input for kind", { ...valid, input: { messageId: "m1" } }],
      ["wrong makes for kind", { ...valid, makes: "rows" }],
      ["empty may", { ...valid, may: [] }],
      ["invented capability", { ...valid, may: ["draft_posts", "invented_power"] }],
      ["widened with real roster capability", { ...valid, may: ["draft_posts", "reply_customers"] }],
      ["duplicate capability", { ...valid, may: ["draft_posts", "draft_posts"] }],
      ["missing job's own capability", { ...valid, may: ["draft_books"] }],
      ["may past MAX_MAY", { ...valid, may: Array.from({ length: MAX_MAY + 1 }, () => "draft_posts") }],
      ["float capSatang", { ...valid, capSatang: 12.5 }],
      ["negative capSatang", { ...valid, capSatang: -1 }],
      ["capSatang over bound", { ...valid, capSatang: MAX_CAP_SATANG + 1 }],
      ["NaN capSatang", { ...valid, capSatang: Number.NaN }],
      ["mismatched place for api job", { ...valid, place: "computer" }],
      ["unknown place", { ...valid, place: "moon" }],
      ["unknown askedBy", { ...valid, askedBy: "stranger" }],
      ["non-object", "sheet"],
    ];
    for (const [label, candidate] of bad) {
      expect(parseJobSheet(candidate, isTestActor), label).toBeNull();
    }
  });

  it("throws when makeJobSheet is given an invalid job, unknown capability, or non-integer cap", () => {
    expect(() => makeJobSheet({ kind: "post", topic: "   " }, { askedBy: "owner" })).toThrow();
    expect(() => makeJobSheet({ kind: "post", topic: "ok" }, { askedBy: "owner", capSatang: 1.5 })).toThrow();
    expect(() => makeJobSheet({ kind: "post", topic: "ok" }, { askedBy: "owner", capSatang: -1 })).toThrow();
    const badRegister = {
      ...SHOP_JOBS,
      bogus: {
        input: "topic",
        capability: "not_in_member_grants",
        maxOutputTokens: 100,
        makes: "draft",
        startedFrom: ["admin"],
        icon: "post",
        place: "api",
      },
    } as const satisfies JobRegister;
    expect(() => makeJobSheet({ kind: "bogus", topic: "ok" }, { askedBy: "owner" }, badRegister)).toThrow(/unknown capability/);
  });
});

describe("adding a made-up seventh kind touches only the register and word files", () => {
  const WITH_SEVENTH = {
    ...SHOP_JOBS,
    faq_page: {
      input: "topic",
      capability: "draft_posts",
      maxOutputTokens: 2000,
      makes: "file",
      startedFrom: ["chat", "admin"],
      icon: "post",
      place: "api",
    },
  } as const satisfies JobRegister;

  it("automatically extends job kinds, chat kinds, icons, parser, chat builder, and JobSheetV1", () => {
    expect(jobKindsOf(WITH_SEVENTH)).toContain("faq_page");
    expect(chatJobKindsOf(WITH_SEVENTH)).toContain("faq_page");
    expect(chatJobKindsOf(WITH_SEVENTH)).not.toContain("books_sheet");
    expect(jobIconsOf(WITH_SEVENTH).faq_page).toBe("post");
    expect(ownerOf(DEFAULT_ROSTER, WITH_SEVENTH.faq_page.capability)?.id).toBe("pim");
    expect(parseJob({ kind: "faq_page", topic: "  shipping times  " }, WITH_SEVENTH)).toEqual({
      kind: "faq_page",
      topic: "shipping times",
    });
    expect(chatJobFromWords("faq_page", "shipping times", WITH_SEVENTH)).toEqual({
      kind: "faq_page",
      topic: "shipping times",
    });
    const sheet = makeJobSheet({ kind: "faq_page", topic: "shipping times" }, { askedBy: "owner" }, WITH_SEVENTH);
    expect(sheet).toEqual({
      v: 1,
      kind: "faq_page",
      input: { topic: "shipping times" },
      makes: "file",
      may: ["draft_posts"],
      capSatang: null,
      place: "api",
      askedBy: "owner",
    });
    expect(parseJobSheet(sheet, isTestActor, { register: WITH_SEVENTH })).toEqual(sheet);
  });

  it("fails TypeScript typecheck when a seventh kind has no words, and passes once words are added", () => {
    const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
    const indexPath = join(pkgRoot, "src", "index");
    const tscBin = join(pkgRoot, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");

    function runTsc(files: Record<string, string>): { ok: boolean; output: string } {
      const dir = mkdtempSync(join(tmpdir(), "shop-jobs-tsc-"));
      try {
        for (const [name, content] of Object.entries(files)) {
          writeFileSync(join(dir, name), content, "utf8");
        }
        writeFileSync(
          join(dir, "tsconfig.json"),
          JSON.stringify({
            compilerOptions: {
              target: "ES2024",
              module: "ESNext",
              moduleResolution: "Bundler",
              strict: true,
              noEmit: true,
              skipLibCheck: true,
            },
            include: ["./*.ts"],
          }),
          "utf8",
        );
        try {
          execFileSync(tscBin, ["-p", join(dir, "tsconfig.json")], { encoding: "utf8", stdio: "pipe" });
          return { ok: true, output: "" };
        } catch (err) {
          const e = err as { stdout?: string; stderr?: string };
          return { ok: false, output: `${e.stdout ?? ""}\n${e.stderr ?? ""}` };
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    const registerWithSeventh = `
      import { SHOP_JOBS, type ChatJobKindOf, type JobKindOf, type JobRegister } from ${JSON.stringify(indexPath)};
      export const REG = {
        ...SHOP_JOBS,
        faq_page: {
          input: "topic",
          capability: "draft_posts",
          maxOutputTokens: 2000,
          makes: "file",
          startedFrom: ["chat", "admin"],
          icon: "post",
          place: "api",
        },
      } as const satisfies JobRegister;
      export type Kind = JobKindOf<typeof REG>;
      export type ChatKind = ChatJobKindOf<typeof REG>;
    `;

    // Missing words for the 7th kind must fail typecheck on both all-kinds and chat-kinds word maps.
    const missingWords = `
      import type { ChatKind, Kind } from "./register";
      export const ALL_WORDS: Readonly<Record<Kind, string>> = {
        reply: "Reply",
        post: "Post",
        page: "Page",
        price_sheet: "Price list",
        daily_summary: "Sales summary",
        books_sheet: "Books",
      };
      export const CHAT_WORDS: Readonly<Record<ChatKind, string>> = {
        reply: "a reply",
        post: "a post",
        page: "a page",
        price_sheet: "a price list",
        daily_summary: "a summary",
      };
    `;
    const missing = runTsc({ "register.ts": registerWithSeventh, "words.ts": missingWords });
    expect(missing.ok).toBe(false);
    expect(missing.output).toContain("Property 'faq_page' is missing");
    expect(missing.output).toContain("Readonly<Record<Kind, string>>");
    expect(missing.output).toContain("Readonly<Record<ChatKind, string>>");

    // Adding ONLY the words for the 7th kind makes typecheck pass with zero errors.
    const completeWords = `
      import type { ChatKind, Kind } from "./register";
      export const ALL_WORDS: Readonly<Record<Kind, string>> = {
        reply: "Reply",
        post: "Post",
        page: "Page",
        price_sheet: "Price list",
        daily_summary: "Sales summary",
        books_sheet: "Books",
        faq_page: "FAQ page",
      };
      export const CHAT_WORDS: Readonly<Record<ChatKind, string>> = {
        reply: "a reply",
        post: "a post",
        page: "a page",
        price_sheet: "a price list",
        daily_summary: "a summary",
        faq_page: "an FAQ page",
      };
    `;
    expect(runTsc({ "register.ts": registerWithSeventh, "words.ts": completeWords })).toEqual({ ok: true, output: "" });
  });
});
