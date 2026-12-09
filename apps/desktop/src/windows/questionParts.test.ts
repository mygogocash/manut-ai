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
import { OWN_WORDS, questionAnswer, questionParts } from "./questionParts";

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

    // Multi-question interviews, multi-select questions, and expired questions stay words only.
    expect(questionParts(makeQuestion({ expired: "timeout" }))).toBeNull();
    expect(questionParts(makeQuestion({ multi: true }))).toBeNull();
    expect(
      questionParts(
        makeQuestion({
          questions: [
            { qid: "q-1", question: "First?" },
            { qid: "q-2", question: "Second?" },
          ],
        }),
      ),
    ).toBeNull();
  });

  it("maps choice ids and own words cleanly and refuses invalid ids or blank text", () => {
    const q = makeQuestion({ choices: ["Alpha", "Beta"] });
    expect(questionAnswer(q, "c0", "")).toBe("Alpha");
    expect(questionAnswer(q, "c1", "")).toBe("Beta");
    expect(questionAnswer(q, "c2", "")).toBeNull();
    expect(questionAnswer(q, "c01", "")).toBeNull();
    expect(questionAnswer(q, OWN_WORDS, "  custom answer  ")).toBe("custom answer");
    expect(questionAnswer(q, OWN_WORDS, "   ")).toBeNull();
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
