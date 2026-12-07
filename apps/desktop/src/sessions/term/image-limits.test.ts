// Verifies the pure leaf extractions that break six isolated circular dependencies in apps/desktop/src:
// 1) sessions/term/engine-image.ts > kitty-overlay.ts > kitty-placeholders.ts (through image-limits.ts)
// 2) code/LaneFiles.tsx > FileActions.tsx > FileEditor.tsx (through ReadOnlyFile.tsx)
// 3) chat/activity/Subagents.tsx > harness/AgentChat.tsx [> chat/activity/Activity.slot.tsx] (through SubagentLine.tsx and StepRow.tsx)
// 4) tasks/MeView.tsx > TasksPage.tsx and TasksPage.tsx > PullsView.tsx (through taskParts.tsx)
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";
import * as imageLimits from "./image-limits";
import * as engineImage from "./engine-image";
import { ReadOnlyFile } from "../../code/ReadOnlyFile";
import { ReadOnlyFile as ReexportedReadOnlyFile } from "../../code/LaneFiles";
import { rowMs, SubagentLine, waitingSubs } from "../../chat/activity/SubagentLine";
import { rowMs as reexportedRowMs, SubagentLine as ReexportedSubagentLine, waitingSubs as reexportedWaitingSubs } from "../../chat/activity/Subagents";
import { StepRow } from "../../chat/activity/StepRow";
import { StepRow as ReexportedStepRow } from "../../chat/activity/Activity.slot";
import { ago, Drawer, StateMark } from "../../tasks/taskParts";
import { ago as reexportedAgo, Drawer as ReexportedDrawer, StateMark as ReexportedStateMark } from "../../tasks/TasksPage";

const SRC_DIR = fileURLToPath(new URL("../..", import.meta.url));

/** Extracts relative runtime module specifiers from a TypeScript/TSX source string via the TypeScript parser, ignoring
 *  type-only imports/exports and comments so string literals or type imports never create false positives. */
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
  const normalized = specifier.replace(/\.(?:m?js|jsx)$/, "");
  const base = resolve(dirname(fromFile), normalized);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, resolve(base, "index.ts"), resolve(base, "index.tsx")];
  return (
    candidates.find(
      (candidate) =>
        (candidate.endsWith(".ts") || candidate.endsWith(".tsx")) && existsSync(candidate) && statSync(candidate).isFile(),
    ) ?? null
  );
}

const edgeCache = new Map<string, string[]>();

function localImportsOf(file: string): string[] {
  const cached = edgeCache.get(file);
  if (cached) return cached;
  const source = readFileSync(file, "utf8");
  const resolved = runtimeRelativeSpecifiers(source, file)
    .map((spec) => resolveLocalModule(file, spec))
    .filter((next): next is string => next !== null);
  edgeCache.set(file, resolved);
  return resolved;
}

/** Walks transitive runtime imports starting at `entry` and returns true if `target` is reachable. */
function reachesModule(entry: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [...localImportsOf(entry)];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === target) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of localImportsOf(cur)) {
      if (!seen.has(next)) stack.push(next);
    }
  }
  return false;
}

const src = (rel: string) => resolve(SRC_DIR, rel);

describe("extracted leaf exports keep full backwards compatibility", () => {
  it("preserves exact values and re-export identity across all four broken clusters", () => {
    expect(imageLimits.IMAGE_STORAGE_MB).toBe(32);
    expect(imageLimits.IMAGE_SEQUENCE_BYTES).toBe(8 * 1024 * 1024);
    expect(imageLimits.PIXEL_LIMIT).toBe((32 * 1_000_000) / 4);
    expect(engineImage.IMAGE_STORAGE_MB).toBe(imageLimits.IMAGE_STORAGE_MB);
    expect(engineImage.IMAGE_SEQUENCE_BYTES).toBe(imageLimits.IMAGE_SEQUENCE_BYTES);
    expect(engineImage.PIXEL_LIMIT).toBe(imageLimits.PIXEL_LIMIT);

    expect(ReexportedReadOnlyFile).toBe(ReadOnlyFile);
    expect(ReexportedSubagentLine).toBe(SubagentLine);
    expect(reexportedRowMs).toBe(rowMs);
    expect(reexportedWaitingSubs).toBe(waitingSubs);
    expect(ReexportedStepRow).toBe(StepRow);
    expect(reexportedAgo).toBe(ago);
    expect(ReexportedDrawer).toBe(Drawer);
    expect(ReexportedStateMark).toBe(StateMark);
  });
});

describe("desktop isolated circular dependency regressions", () => {
  it("parses runtime imports and exports accurately while ignoring type-only imports and comments", () => {
    const sample = [
      "// import { IMAGE_STORAGE_MB } from './engine-image';",
      "import type { Transmitted } from './kitty-placeholders';",
      "import { type Placeholders } from './kitty-overlay';",
      "import { IMAGE_STORAGE_MB } from './image-limits';",
      "import def, { type OnlyType } from './mixed-default';",
      "import './side-effect';",
      "export type { FilesState } from './fileStore';",
      "export { type Step } from '../../state/store';",
      "export { ReadOnlyFile } from './ReadOnlyFile';",
      "export * from './star-reexport';",
      "const lazy = () => import('./CodeMirrorFile');",
    ].join("\n");
    expect(runtimeRelativeSpecifiers(sample, "sample.tsx")).toEqual([
      "./image-limits",
      "./mixed-default",
      "./side-effect",
      "./ReadOnlyFile",
      "./star-reexport",
      "./CodeMirrorFile",
    ]);
  });

  it("keeps the 3-file terminal image cluster acyclic through sessions/term/image-limits.ts", () => {
    const engine = src("sessions/term/engine-image.ts");
    const overlay = src("sessions/term/kitty-overlay.ts");
    const placeholders = src("sessions/term/kitty-placeholders.ts");
    const limits = src("sessions/term/image-limits.ts");

    expect(localImportsOf(limits)).toEqual([]);
    expect(reachesModule(placeholders, engine)).toBe(false);
    expect(reachesModule(placeholders, overlay)).toBe(false);
    expect(reachesModule(overlay, engine)).toBe(false);
    // Forward direction remains intact so the regression check stays meaningful.
    expect(reachesModule(engine, overlay)).toBe(true);
    expect(reachesModule(overlay, placeholders)).toBe(true);
    expect(reachesModule(placeholders, limits)).toBe(true);
  });

  it("keeps the code lane file cluster acyclic through code/ReadOnlyFile.tsx", () => {
    const laneFiles = src("code/LaneFiles.tsx");
    const fileActions = src("code/FileActions.tsx");
    const fileEditor = src("code/FileEditor.tsx");
    const readOnly = src("code/ReadOnlyFile.tsx");

    expect(reachesModule(fileEditor, laneFiles)).toBe(false);
    expect(reachesModule(fileEditor, fileActions)).toBe(false);
    expect(reachesModule(fileActions, laneFiles)).toBe(false);
    expect(reachesModule(readOnly, laneFiles)).toBe(false);
    expect(reachesModule(readOnly, fileEditor)).toBe(false);
    expect(reachesModule(readOnly, fileActions)).toBe(false);
    // Forward direction remains intact.
    expect(reachesModule(laneFiles, fileActions)).toBe(true);
    expect(reachesModule(fileActions, fileEditor)).toBe(true);
    expect(reachesModule(fileEditor, readOnly)).toBe(true);
  });

  it("keeps Subagents, AgentChat, and Activity.slot acyclic through SubagentLine.tsx and StepRow.tsx", () => {
    const activity = src("chat/activity/Activity.slot.tsx");
    const subagents = src("chat/activity/Subagents.tsx");
    const agentChat = src("harness/AgentChat.tsx");
    const subagentLine = src("chat/activity/SubagentLine.tsx");
    const stepRow = src("chat/activity/StepRow.tsx");

    expect(reachesModule(agentChat, subagents)).toBe(false);
    expect(reachesModule(agentChat, activity)).toBe(false);
    expect(reachesModule(subagentLine, agentChat)).toBe(false);
    expect(reachesModule(subagentLine, subagents)).toBe(false);
    expect(reachesModule(subagentLine, activity)).toBe(false);
    expect(reachesModule(stepRow, agentChat)).toBe(false);
    expect(reachesModule(stepRow, subagents)).toBe(false);
    expect(reachesModule(stepRow, activity)).toBe(false);
    // Forward direction remains intact.
    expect(reachesModule(activity, subagents)).toBe(true);
    expect(reachesModule(subagents, agentChat)).toBe(true);
    expect(reachesModule(agentChat, subagentLine)).toBe(true);
    expect(reachesModule(agentChat, stepRow)).toBe(true);
  });

  it("keeps TasksPage, MeView, and PullsView acyclic through tasks/taskParts.tsx", () => {
    const tasksPage = src("tasks/TasksPage.tsx");
    const meView = src("tasks/MeView.tsx");
    const pullsView = src("tasks/PullsView.tsx");
    const taskParts = src("tasks/taskParts.tsx");

    expect(reachesModule(meView, tasksPage)).toBe(false);
    expect(reachesModule(pullsView, tasksPage)).toBe(false);
    expect(reachesModule(taskParts, tasksPage)).toBe(false);
    expect(reachesModule(taskParts, meView)).toBe(false);
    expect(reachesModule(taskParts, pullsView)).toBe(false);
    // Forward direction remains intact.
    expect(reachesModule(tasksPage, meView)).toBe(true);
    expect(reachesModule(tasksPage, pullsView)).toBe(true);
    expect(reachesModule(meView, taskParts)).toBe(true);
    expect(reachesModule(pullsView, taskParts)).toBe(true);
  });
});
