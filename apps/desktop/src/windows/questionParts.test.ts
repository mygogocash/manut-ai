// Verifies the extracted leaf module windows/questionParts.ts: both its own question-formatting and answer-matching
// rules (including protocol limits and limit+1) and the cycle-regression invariant that chat/cards/respond.ts never
// imports windows/laneProjection.ts (directly or transitively through windows/questionParts.ts).
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";
import type { ClarifyItem } from "../state/types";
import { LIMITS } from "./protocol";
import { clarificationAnswer, OWN_WORDS, questionAnswer, questionInterviewAnswers, questionMultiAnswer, questionParts, windowQuestionParts } from "./questionParts";

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));

function makeQuestion(over: Partial<ClarifyItem> = {}): ClarifyItem {
  return {
    kind: "clarify",
    id: "q1",
    request_id: "req-1",
    question: "Which target should run?",
    choices: ["Staging", "Dev"],
    ts: 1,
    ...over,
  };
}

/** Extracts relative runtime module specifiers from a TypeScript source string via the TS parser, ignoring type-only
 *  imports/exports and comments so string literals never trigger false positives. */
function runtimeRelativeSpecifiers(sourceText: string, fileName: string): string[] {
  const sf = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const specifiers: string[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const isTypeOnly =
        clause !== undefined &&
        (clause.isTypeOnly ||
          (clause.name === undefined &&
            clause.namedBindings !== undefined &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((el) => el.isTypeOnly)));
      if (!isTypeOnly && node.moduleSpecifier.text.startsWith(".")) {
        specifiers.push(node.moduleSpecifier.text);
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const isTypeOnly =
        node.isTypeOnly ||
        (node.exportClause !== undefined &&
          ts.isNamedExports(node.exportClause) &&
          node.exportClause.elements.length > 0 &&
          node.exportClause.elements.every((el) => el.isTypeOnly));
      if (!isTypeOnly && node.moduleSpecifier.text.startsWith(".")) {
        specifiers.push(node.moduleSpecifier.text);
      }
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text.startsWith(".")
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return specifiers;
}

/** Resolves a relative specifier from `fromFile` to an existing TypeScript source file on disk. */
function resolveLocalModule(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, resolve(base, "index.ts"), resolve(base, "index.tsx")];
  return candidates.find((candidate) => existsSync(candidate) && (candidate.endsWith(".ts") || candidate.endsWith(".tsx"))) ?? null;
}

/** Walks transitive runtime imports starting at `entry` and returns true if `target` is reachable. */
function reachesModule(entry: string, target: string): boolean {
  const seen = new Set<string>([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const source = readFileSync(current, "utf8");
    for (const spec of runtimeRelativeSpecifiers(source, current)) {
      const next = resolveLocalModule(current, spec);
      if (!next) continue;
      if (next === target) return true;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

describe("questionParts and questionAnswer", () => {
  it("formats single-choice questions with an Other option and open questions with Your answer", () => {
    const withChoices = questionParts(makeQuestion({ choices: ["Staging", "  ", "Dev"] }));
    expect(withChoices).toEqual({
      title: "Which target should run?",
      exactAction: "",
      options: [
        { id: "c0", label: "Staging" },
        { id: "c1", label: "Dev" },
        { id: OWN_WORDS, label: expect.any(String) },
      ],
    });

    const freeText = questionParts(makeQuestion({ choices: [] }));
    expect(freeText?.options).toHaveLength(1);
    expect(freeText?.options[0].id).toBe(OWN_WORDS);
  });

  it("enforces protocol option and label byte caps (limit and limit plus one)", () => {
    // LIMITS.options - 1 choices fit alongside OWN_WORDS; LIMITS.options choices leave no room for OWN_WORDS.
    const maxChoices = Array.from({ length: LIMITS.options - 1 }, (_, i) => `Choice ${i}`);
    expect(questionParts(makeQuestion({ choices: maxChoices }))?.options).toHaveLength(LIMITS.options);
    expect(questionParts(makeQuestion({ choices: [...maxChoices, "One too many"] }))).toBeNull();

    // A choice at exactly LIMITS.labelBytes fits; one byte longer drops the whole question back to words only.
    expect(questionParts(makeQuestion({ choices: ["a".repeat(LIMITS.labelBytes)] }))).not.toBeNull();
    expect(questionParts(makeQuestion({ choices: ["a".repeat(LIMITS.labelBytes + 1)] }))).toBeNull();

    // A question longer than LIMITS.labelBytes moves intact into exactAction instead of being cut.
    const longQuestion = "q".repeat(LIMITS.labelBytes + 1);
    const wrapped = questionParts(makeQuestion({ question: longQuestion, choices: ["Yes"] }));
    expect(wrapped?.exactAction).toBe(longQuestion);

    // Expired questions stay words only.
    expect(questionParts(makeQuestion({ expired: "timeout" }))).toBeNull();

    // Multi-pick questions carry multi: true, and enforce the same option/label byte limits (item 265b).
    const multi = questionParts(makeQuestion({ multi: true, choices: ["Staging", "Dev"] }));
    expect(multi).toEqual({
      title: "Which target should run?",
      exactAction: "",
      multi: true,
      options: [
        { id: "c0", label: "Staging" },
        { id: "c1", label: "Dev" },
        { id: OWN_WORDS, label: expect.any(String) },
      ],
    });
    expect(questionParts(makeQuestion({ multi: true, choices: maxChoices }))?.multi).toBe(true);
    expect(questionParts(makeQuestion({ multi: true, choices: [...maxChoices, "Too many"] }))).toBeNull();

    // Multi-question interviews carry positional q0..qN-1 ids and enforce question/option/text limits (item 265b).
    const iv = questionParts(
      makeQuestion({
        questions: [
          { qid: "target_env", question: "Which target?", choices: ["Staging", "Prod"] },
          { qid: "checks", question: "Which checks?", choices: ["Lint", "Tests"], multi_select: true },
          { qid: "notes", question: "Any notes?" },
        ],
      }),
    );
    expect(iv).toMatchObject({
      exactAction: "",
      options: [{ id: "submit", label: expect.any(String) }],
      questions: [
        { id: "q0", question: "Which target?", multi: false, options: [{ id: "c0", label: "Staging" }, { id: "c1", label: "Prod" }, { id: OWN_WORDS, label: expect.any(String) }] },
        { id: "q1", question: "Which checks?", multi: true, options: [{ id: "c0", label: "Lint" }, { id: "c1", label: "Tests" }, { id: OWN_WORDS, label: expect.any(String) }] },
        { id: "q2", question: "Any notes?", multi: false, options: [{ id: OWN_WORDS, label: expect.any(String) }] },
      ],
    });
    const maxQs = Array.from({ length: LIMITS.questions }, (_, i) => ({ qid: `id-${i}`, question: `Q${i}?`, choices: ["Yes"] }));
    expect(questionParts(makeQuestion({ questions: maxQs }))?.questions).toHaveLength(LIMITS.questions);
    expect(questionParts(makeQuestion({ questions: [...maxQs, { qid: "over", question: "One too many?" }] }))).toBeNull();
    expect(questionParts(makeQuestion({ questions: [{ qid: "a", question: "Q1?", choices: maxChoices }, { qid: "b", question: "Q2?" }] }))).not.toBeNull();
    expect(questionParts(makeQuestion({ questions: [{ qid: "a", question: "Q1?", choices: [...maxChoices, "Over"] }, { qid: "b", question: "Q2?" }] }))).toBeNull();
    expect(questionParts(makeQuestion({ questions: [{ qid: "a", question: "q".repeat(LIMITS.textBytes) }, { qid: "b", question: "Q2?" }] }))).not.toBeNull();
    expect(questionParts(makeQuestion({ questions: [{ qid: "a", question: "q".repeat(LIMITS.textBytes + 1) }, { qid: "b", question: "Q2?" }] }))).toBeNull();
  });

  it("maps choice ids and own words cleanly and refuses invalid ids, mismatched shapes, or smuggled text", () => {
    const q = makeQuestion({ choices: ["Alpha", "Beta"] });
    expect(questionAnswer(q, "c0", "")).toBe("Alpha");
    expect(questionAnswer(q, "c1", "")).toBe("Beta");
    expect(questionAnswer(q, "c0", "smuggled")).toBeNull();
    expect(questionAnswer(q, "c2", "")).toBeNull();
    expect(questionAnswer(q, "c01", "")).toBeNull();
    expect(questionAnswer(q, OWN_WORDS, "  custom answer  ")).toBe("custom answer");
    expect(questionAnswer(q, OWN_WORDS, "   ")).toBeNull();
    expect(clarificationAnswer(q, { choiceIds: ["c0"], text: "" })).toBeNull();

    // Multi-pick mapping: exact agent strings + optional trimmed other as JSON array.
    const mq = makeQuestion({ multi: true, choices: ["Alpha — fast", "Beta — safe"] });
    expect(questionMultiAnswer(mq, ["c0", "c1"], "")).toBe(JSON.stringify(["Alpha — fast", "Beta — safe"]));
    expect(questionMultiAnswer(mq, ["c1", OWN_WORDS], "  Gamma  ")).toBe(JSON.stringify(["Beta — safe", "Gamma"]));
    expect(questionMultiAnswer(mq, [OWN_WORDS], "Only custom")).toBe(JSON.stringify(["Only custom"]));
    expect(questionMultiAnswer(mq, [], "")).toBeNull();
    expect(questionMultiAnswer(mq, ["c0", "c0"], "")).toBeNull();
    expect(questionMultiAnswer(mq, ["c0"], "smuggled")).toBeNull();
    expect(questionMultiAnswer(mq, [OWN_WORDS], "   ")).toBeNull();
    expect(questionMultiAnswer(mq, ["c9"], "")).toBeNull();
    expect(clarificationAnswer(mq, { choiceId: "c0", text: "" })).toBeNull();

    // Interview mapping: positional q0..qN-1 back to original qids, with skipped, single, multi, and other.
    const iv = makeQuestion({
      questions: [
        { qid: "env", question: "Target?", choices: ["Staging", "Prod"] },
        { qid: "checks", question: "Checks?", choices: ["Lint", "Tests"], multi_select: true },
        { qid: "note", question: "Notes?" },
      ],
    });
    expect(
      questionInterviewAnswers(iv, [
        { questionId: "q0", choiceIds: ["c1"], text: "" },
        { questionId: "q1", choiceIds: ["c0", OWN_WORDS], text: "  Typecheck  " },
        { questionId: "q2", choiceIds: [], text: "" },
      ]),
    ).toEqual({
      env: "Prod",
      checks: JSON.stringify(["Lint", "Typecheck"]),
      note: null,
    });
    expect(questionInterviewAnswers(iv, [{ questionId: "q0", choiceIds: ["c0", "c1"], text: "" }])).toBeNull();
    expect(questionInterviewAnswers(iv, [{ questionId: "q0", choiceIds: ["c0"], text: "smuggled" }])).toBeNull();
    expect(questionInterviewAnswers(iv, [{ questionId: "q0", choiceIds: [], text: "smuggled" }])).toBeNull();
    expect(questionInterviewAnswers(iv, [{ questionId: "q2", choiceIds: [OWN_WORDS], text: "   " }])).toBeNull();
    expect(questionInterviewAnswers(iv, [{ questionId: "q9", choiceIds: [], text: "" }])).toBeNull();
    expect(questionInterviewAnswers(iv, [{ questionId: "q0", choiceIds: [], text: "" }, { questionId: "q0", choiceIds: [], text: "" }])).toBeNull();
    expect(clarificationAnswer(iv, { choiceId: "c0", text: "" })).toBeNull();
    expect(clarificationAnswer(iv, { choiceIds: ["c0"], text: "" })).toBeNull();
  });
});

// Item 265b (cross-model review of #1212): what the window draws must be what the protocol carries, or main's view of the lane is refused
// whole while main has already given the question's controls to the window, and nobody can answer it.
describe("what the window can carry of a question", () => {
  // the shapes text can take around surrogates: a lone high one, a lone low one, a low one before a high one, and a pair (an emoji),
  // which is one character and must never be taken for a lone one
  const HIGH = "\uD83D";
  const LOW = "\uDE00";
  const EMOJI = "\uD83D\uDE00";

  it("is words for a request id that is empty or holds a lone surrogate, and for an item id that holds one, and a card for an emoji in either", () => {
    // the card's parts are there: only what the protocol carries of the ids makes it words
    expect(questionParts(makeQuestion({ request_id: "" }))).not.toBeNull();
    expect(windowQuestionParts(makeQuestion({ request_id: "" }))).toBeNull();
    for (const lone of [HIGH, LOW, `${LOW}${HIGH}`]) {
      expect(windowQuestionParts(makeQuestion({ request_id: `req-${lone}` }))).toBeNull();
      expect(windowQuestionParts(makeQuestion({ id: `q-${lone}` }))).toBeNull();
    }
    expect(windowQuestionParts(makeQuestion({ id: `clarify-${EMOJI}`, request_id: EMOJI }))).not.toBeNull();
  });

  it("shows a lone surrogate in a question's words as the replacement mark, keeps an emoji whole, and answers with the agent's own strings", () => {
    const single = makeQuestion({ question: `Which ${HIGH}target?`, choices: [`Staging${LOW}`, `Dev ${EMOJI}`] });
    const parts = windowQuestionParts(single)!;
    expect(parts.title).toBe("Which \uFFFDtarget?");
    expect(parts.options.map((o) => o.label).slice(0, 2)).toEqual(["Staging\uFFFD", `Dev ${EMOJI}`]);
    // the window's copy is the only thing changed: a pick answers with the choice exactly as the agent gave it
    expect(clarificationAnswer(single, { choiceId: "c0", text: "" })).toBe(`Staging${LOW}`);
    expect(clarificationAnswer(single, { choiceId: "c1", text: "" })).toBe(`Dev ${EMOJI}`);
    const iv = makeQuestion({
      questions: [
        { qid: "env", question: `Target ${LOW}${HIGH}?`, choices: [`Prod${HIGH}`, "Dev"] },
        { qid: "note", question: `Notes ${EMOJI}?` },
      ],
    });
    const ivParts = windowQuestionParts(iv)!;
    expect(ivParts.questions!.map((q) => q.question)).toEqual(["Target \uFFFD\uFFFD?", `Notes ${EMOJI}?`]);
    expect(ivParts.questions![0]!.options[0]!.label).toBe("Prod\uFFFD");
    expect(clarificationAnswer(iv, { answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }] })).toEqual({ env: `Prod${HIGH}`, note: null });
  });
});

describe("respond.ts to laneProjection.ts cycle regression", () => {
  it("keeps chat/cards/respond.ts free of any runtime dependency on windows/laneProjection.ts", () => {
    const respondFile = resolve(SRC_DIR, "chat/cards/respond.ts");
    const laneProjectionFile = resolve(SRC_DIR, "windows/laneProjection.ts");
    const questionPartsFile = resolve(SRC_DIR, "windows/questionParts.ts");

    expect(reachesModule(respondFile, laneProjectionFile)).toBe(false);
    expect(reachesModule(questionPartsFile, respondFile)).toBe(false);
    expect(reachesModule(questionPartsFile, laneProjectionFile)).toBe(false);
    // Since item 221c the card's buttons and words live in answerButtons.ts, which both read, so the projection no longer reaches respond.ts
    // at all; the check stays meaningful because the walk does find the projection's way to the buttons.
    expect(reachesModule(laneProjectionFile, respondFile)).toBe(false);
    expect(reachesModule(laneProjectionFile, resolve(SRC_DIR, "chat/cards/answerButtons.ts"))).toBe(true);
    expect(reachesModule(respondFile, resolve(SRC_DIR, "chat/cards/answerButtons.ts"))).toBe(true);
  });

  it("parses runtime imports and exports accurately while ignoring type-only imports and comments", () => {
    const sample = [
      "// import { questionParts } from './laneProjection';",
      "import type { AskParts } from './laneProjection';",
      "import { type CardButton } from '../chat/cards/respond';",
      "import { questionParts } from './questionParts';",
      "export type { ClarifyItem } from '../state/types';",
      "export { OWN_WORDS } from './types';",
      "const lazy = () => import('./protocol');",
    ].join("\n");
    expect(runtimeRelativeSpecifiers(sample, "sample.ts")).toEqual(["./questionParts", "./types", "./protocol"]);
  });
});
