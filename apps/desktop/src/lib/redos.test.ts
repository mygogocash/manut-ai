import { describe, expect, it } from "vitest";
import { endsWithAsciiCI, parseFenceLine, stripMarkdownLinks, trimChars, trimEndChars, trimEndWhitespaceAndChars } from "./linearText";
import { cutQuote } from "../chat/box/quote";
import { parseChoice } from "../chat/cards/choices";
import { riskOf } from "../chat/cards/risk";
import { svgRatio } from "../chat/drawing/drawingDoc";
import { parseDrafts, stripDrafts } from "../chat/parts/agentDraft";
import { splitMedia } from "../chat/parts/mediaLines";
import { findMentions } from "../chat/parts/mentions";
import { toWire } from "../chat/parts/skillTokens";
import { classify } from "../code/command/classify";
import { resolve } from "../code/command/paths";
import { fold } from "../code/command/protected";
import { readTestOutput, testsRunOutside } from "../code/testRun";
import { fencedBlocks } from "../jobs/helperBlocks";
import { nameLine } from "../pages/routines";
import { watchSentence } from "../pages/watch";
import { clean } from "../report/report";
import { commandText } from "../running/model";
import { modelName } from "../runs/format";
import { fileActsAlone } from "../runtime/skillBundle";
import { folderName, parentPath, tildePath } from "../sessions/agents";
import { mockNewId } from "../sessions/custom";
import { scratchPath, scratchWhen } from "../sessions/scratch";
import { trimTerminalSelection } from "../sessions/term/engine-copy";
import { detectPathLinks } from "../sessions/term/engine-paths";
import { fontFamilies } from "../sessions/term/import";
import { generateTrimmedCandidates } from "../sessions/term/link-fallbacks";
import { detectLinks, OperatingSystem } from "../sessions/term/link-parsing";
import { clipTitle, promptTitle } from "../sessions/titles";
import { plain } from "../sidebar/BotRow";
import { hideSplitBlocks } from "../threads/types";
import { fileNameFor } from "../workflows/form";

const N = 50_000;
// Every fixed path runs under 1 ms locally on 50k chars (down from 700 ms to 5,100 ms O(n^2) before);
// 40 ms gives headroom for loaded CI runners while still catching any polynomial backtracking immediately.
const BUDGET_MS = 40;

function timed<T>(warmup: () => void, run: () => T): { value: T; ms: number } {
  warmup();
  const t0 = performance.now();
  const value = run();
  return { value, ms: performance.now() - t0 };
}

describe("linearText helpers", () => {
  it("matches exact semantics of trailing/edge trims and markdown link stripping", () => {
    expect(trimEndChars("/a/b///", "/")).toBe("/a/b");
    expect(trimEndChars("a\\/", "/\\")).toBe("a");
    expect(trimEndChars("plain", "/")).toBe("plain");
    expect(trimChars("---abc---", "-")).toBe("abc");
    expect(trimChars("---", "-")).toBe("");
    expect(trimEndWhitespaceAndChars("hello,  ", ",;")).toBe("hello");
    expect(stripMarkdownLinks("see [docs](https://example.com) and ![img](x.png)", false)).toBe("see docs and !img");
    expect(stripMarkdownLinks("see [docs](https://example.com) and ![img](x.png)", true)).toBe("see docs and img");
    expect(stripMarkdownLinks("[unclosed(x)", true)).toBe("[unclosed(x)");
    expect(parseFenceLine("  ```manut-helpers {\"a\":1}  ")).toEqual({ fence: "```", info: "manut-helpers", rest: "{\"a\":1}" });
    expect(parseFenceLine(`${"`".repeat(N)}\nx`)).toBeNull();
    expect(endsWithAsciiCI("\u0130-Bold", "\u0130-Bold".length, "bold")).toBe(true);
    expect(fontFamilies("\u0130-Bold")).toContain("\u0130");
    expect(parseChoice("\u0130 (Recommended)")).toEqual({ title: "\u0130", desc: "", recommended: true });
  });
});

describe("desktop ReDoS guards on adversarial 50k+ inputs", () => {
  it("drawingDoc svgRatio rejects 50k digits + non-digit in linear time", () => {
    const evil = `${"0".repeat(N)}!`;
    const { value, ms } = timed(
      () => svgRatio(null, "100px", "50px"),
      () => svgRatio(null, evil, "50px"),
    );
    expect(value).toBeNull();
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("riskOf handles 50k repeated flag letters and spaces in linear time", () => {
    const rmEvil = `rm -${"r".repeat(N)}!`;
    const cleanNoMatch = `git clean -${"a".repeat(N)}!`;
    const cleanMatch = `git clean -${"f".repeat(N)}!`;
    const chmodEvil = `chmod ${" ".repeat(N)}!`;
    const { value, ms } = timed(
      () => riskOf("rm -rf /"),
      () => [riskOf(rmEvil), riskOf(cleanNoMatch), riskOf(cleanMatch), riskOf(chmodEvil)],
    );
    expect(value[0]).toEqual([]);
    expect(value[1]).toEqual([]);
    expect(value[2].length).toBe(1);
    expect(value[3]).toEqual([]);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("skillBundle fileActsAlone handles 50k backticks in linear time", () => {
    const evil = `${"`".repeat(N)}a`;
    const { value, ms } = timed(
      () => fileActsAlone("SKILL.md", "```!id\n```"),
      () => fileActsAlone("SKILL.md", evil),
    );
    expect(value).toBeNull();
    expect(ms).toBeLessThan(BUDGET_MS);
    expect(fileActsAlone("SKILL.md", "``````  !whoami")?.why).toBe("command");
  });

  it("helperBlocks fencedBlocks and threads hideSplitBlocks handle 50k spaces after fence in linear time", () => {
    const helperEvil = `\`\`\`manut-helpers a${" ".repeat(N)}!`;
    const threadEvil = `\`\`\`manut-thread a${" ".repeat(N)}!`;
    const h = timed(
      () => fencedBlocks("```manut-helpers\n{}\n```", ["manut-helpers"]),
      () => fencedBlocks(helperEvil, ["manut-helpers"]),
    );
    const th = timed(
      () => hideSplitBlocks("```manut-thread\n{}\n```"),
      () => hideSplitBlocks(threadEvil),
    );
    expect(h.value.blocks).toEqual([]);
    expect(h.ms).toBeLessThan(BUDGET_MS);
    expect(th.value).toBe(threadEvil);
    expect(th.ms).toBeLessThan(BUDGET_MS);
  });

  it("mediaLines splitMedia handles 50k trailing spaces after MEDIA: in linear time", () => {
    const evil = `MEDIA:a${" ".repeat(N)}!`;
    const { value, ms } = timed(
      () => splitMedia("MEDIA:/tmp/a.png"),
      () => splitMedia(evil),
    );
    expect(value.paths).toEqual([]);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("agentDraft parseDrafts and stripDrafts handle 4k unclosed manut-agent fences (~60k chars) in linear time", () => {
    const evil = `${"```manut-agent\n".repeat(4_000)}x`;
    const { value, ms } = timed(
      () => {
        parseDrafts("```manut-agent\n{}\n```");
        stripDrafts("```manut-agent\n{}\n```", true);
      },
      () => ({
        drafts: parseDrafts(evil),
        kept: stripDrafts(evil, false),
        streamed: stripDrafts(evil, true),
      }),
    );
    expect(value.drafts).toEqual([]);
    expect(value.kept.length).toBeGreaterThan(0);
    expect(value.streamed).toBe("");
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("cutQuote handles 50k spaces and 50k newlines before non-whitespace in linear time", () => {
    const spEvil = `${" ".repeat(N)}!`;
    const nlEvil = `${"\n".repeat(N)}!`;
    const { value, ms } = timed(
      () => cutQuote("hello  \n"),
      () => [cutQuote(spEvil), cutQuote(nlEvil)],
    );
    expect(value[0].quote.length).toBe(3_000);
    expect(value[1].quote).toBe("!");
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("titles promptTitle and clipTitle handle 50k dots, brackets, and spaces in linear time", () => {
    const dotsEvil = `${".".repeat(N)}a`;
    const bracketsEvil = `${"[".repeat(N)}!`;
    const clipEvil = `a${" ".repeat(N)}b`;
    const { value, ms } = timed(
      () => {
        promptTitle("Fix login. More details");
        clipTitle("Short title");
      },
      () => [promptTitle(dotsEvil), promptTitle(bracketsEvil), clipTitle(clipEvil, 20)],
    );
    expect(value[0]).toContain("...");
    expect(value[1]).toBe("");
    expect(value[2]).toBe("a\u2026");
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("trimTerminalSelection handles 50k spaces and 50k newlines before sentinel in linear time", () => {
    const spEvil = `${" ".repeat(N)}!`;
    const nlEvil = `${"\n".repeat(N)}!`;
    const { value, ms } = timed(
      () => trimTerminalSelection("a  \n\n"),
      () => [trimTerminalSelection(spEvil), trimTerminalSelection(nlEvil)],
    );
    expect(value[0]).toBe(spEvil);
    expect(value[1]).toBe(nlEvil);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("terminal link helpers handle 50k adversarial characters in linear time", async () => {
    const schemeEvil = `${"a".repeat(N)}//src/app.ts`;
    const pathEvil = `${"/".repeat(N)}\n:10`;
    const dotEvil = `${".".repeat(N)}a`;

    generateTrimmedCandidates("src/a.ts...");
    const tCand = performance.now();
    expect(generateTrimmedCandidates(dotEvil)).toEqual([]);
    expect(performance.now() - tCand).toBeLessThan(BUDGET_MS);

    detectLinks("src/a.ts:10", OperatingSystem.Macintosh);
    const tLinks = performance.now();
    const links = detectLinks(pathEvil, OperatingSystem.Macintosh);
    expect(links.every((l) => l.suffix === undefined)).toBe(true);
    expect(performance.now() - tLinks).toBeLessThan(BUDGET_MS);

    await detectPathLinks("src/a.ts", "/repo", async () => [null], OperatingSystem.Macintosh);
    const tPaths = performance.now();
    expect(await detectPathLinks(schemeEvil, "/repo", async (xs) => xs.map(() => null), OperatingSystem.Macintosh)).toEqual([]);
    expect(performance.now() - tPaths).toBeLessThan(BUDGET_MS);
  });

  it("report clean redacts emails and trims home slashes in linear time on 50k inputs", () => {
    const mailEvil = `${"a".repeat(N)}!`;
    const homeEvil = `${"/".repeat(N)}a`;
    const { value, ms } = timed(
      () => clean("mail a@b.com", "/Users/k/"),
      () => clean(mailEvil, homeEvil),
    );
    expect(value).toBe(mailEvil);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("command guards fold, classify, resolve, and running/model handle 50k adversarial inputs in linear time", () => {
    const where = { root: "/repo", cwd: "/repo", home: "/Users/k" };
    const { ms } = timed(
      () => {
        fold("Package.json.");
        classify(["ps", "aux"], where);
        resolve("a.ts", "/repo/", "/Users/k");
        commandText(["sh", "-c", "echo hi"]);
      },
      () => {
        expect(fold(`${":".repeat(N)}\n${" ".repeat(N)}!`)).toBe(`${":".repeat(N)}\n${" ".repeat(N)}!`);
        expect(classify(["ps", `${"e".repeat(N)}!`], where).action).toBe("read");
        expect(classify(["ps", `${"a".repeat(N)}e`], where).say.key).toBe("kit.say.thisMac");
        expect(resolve("a.ts", `${"/".repeat(N)}!`, "/Users/k")).toBe(`${"/".repeat(N)}!/a.ts`);
        expect(commandText(["sh", `-${"c".repeat(N)}!`, "echo"])).toContain("sh");
      },
    );
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("testRun readTestOutput and testsRunOutside handle 50k adversarial stdout lines in linear time", () => {
    const vitestEvil = ` FAIL  foo ${" ".repeat(N)}\n`;
    const nodeEvil = `\u2716 failing tests:\n\u2716 a${" ".repeat(N)}!`;
    const countEvil = ` Tests  ${"0".repeat(N)}!`;
    const { ms } = timed(
      () => {
        readTestOutput(" Tests  1 passed (1)", { ok: true, runner: "vitest" });
        testsRunOutside("pnpm test", "/repo");
      },
      () => {
        readTestOutput(vitestEvil, { ok: false, runner: "vitest" });
        readTestOutput(nodeEvil, { ok: false, runner: "node" });
        readTestOutput(countEvil, { ok: true, runner: "vitest" });
        testsRunOutside("pnpm test", `${"/".repeat(N)}a`);
      },
    );
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("chat, sidebar, runs, term/import, pages, workflows, and session path helpers stay linear on 50k inputs", () => {
    const spEvil = `${" ".repeat(N)}!`;
    const dashEvil = `a${"-".repeat(N)}!`;
    const slashEvil = `${"/".repeat(N)}a`;
    const bracketEvil = `${"[".repeat(N)}!`;
    const upperEvil = `${"A".repeat(N)}!`;
    const styleEvil = `${"Bold".repeat(12_500)}!`;
    const tierEvil = `${"-fast".repeat(10_000)}!`;

    const { ms } = timed(
      () => {
        parseChoice("Use A (Recommended)");
        plain("See [x](https://a.test)");
        findMentions("@bot-", (n) => (n === "bot" ? "bot" : null));
        toWire("hello $s", ["s"]);
        modelName("glm-5-fast");
        fontFamilies("JetBrainsMono-Regular");
        nameLine({ name: "Check.", asksFirst: true });
        watchSentence({ platform: "slack", channel: "#a", what: "orders.", minutes: 5 });
        fileNameFor("my flow", []);
        mockNewId("My Agent", "my-agent", []);
        scratchPath("/Users/k/", new Date("2026-12-04T09:05:00Z"));
        scratchWhen("/Users/k/manut-scratch/chat-2026-12-04-0905/");
        folderName("/a/b/");
        parentPath("/a/b/");
        tildePath("/a/b", "/a/");
      },
      () => {
        expect(parseChoice(spEvil).recommended).toBe(false);
        expect(plain(bracketEvil)).toBe(bracketEvil);
        expect(findMentions(`@a${"-".repeat(N)}!`, () => null)).toEqual([]);
        expect(toWire(`${" ".repeat(N)}! $s`, ["s"])).toContain("/s");
        expect(modelName(bracketEvil)).toBe(bracketEvil);
        expect(modelName(tierEvil)).toBe(tierEvil);
        expect(fontFamilies(upperEvil).length).toBeGreaterThan(0);
        expect(fontFamilies(styleEvil).length).toBeGreaterThan(0);
        expect(nameLine({ name: spEvil, asksFirst: true })).toContain("!");
        expect(watchSentence({ platform: "slack", channel: "#a", what: `${".".repeat(N)}!`, minutes: 5 })).toContain("!");
        expect(fileNameFor(dashEvil, [])).toBe("a.json");
        expect(mockNewId(dashEvil, "prog", [])).toBe("a");
        expect(scratchPath(slashEvil, new Date("2026-12-04T09:05:00Z"))).toContain("manut-scratch");
        expect(scratchWhen(slashEvil)).toBeNull();
        expect(folderName(slashEvil)).toBe("a");
        expect(parentPath(slashEvil)).toBe("/".repeat(N - 1));
        expect(tildePath("/x", slashEvil)).toBe("/x");
      },
    );
    expect(ms).toBeLessThan(BUDGET_MS * 2);
  });
});
