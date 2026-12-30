import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Proves against the real repository files (item 399) that adding a made-up seventh kind to `packages/shop-jobs`
// fails typecheck in the real word files (`apps/web/src/ops/words/drafts.ts`, `packages/agent-prompts/src/index.ts`,
// and `apps/api/src/chat-jobs.ts`) while consumer types/icon maps (`apps/web/src/api/types.ts`,
// `apps/desktop/src/runtime/http/work.ts`) need zero edits, and that updating only the word files makes typecheck pass.

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const TSC_BIN = join(REPO_ROOT, "apps", "web", "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");

function runTsc(tsconfigPath: string): { ok: boolean; output: string } {
  try {
    execFileSync(TSC_BIN, ["-p", tsconfigPath], { encoding: "utf8", stdio: "pipe", cwd: REPO_ROOT });
    return { ok: true, output: "" };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ""}\n${e.stderr ?? ""}` };
  }
}

describe("shop-jobs seventh-kind wiring against real word files (item 399)", () => {
  it("fails typecheck on the real word files without words, and passes when only the register and word files add it", () => {
    const dir = mkdtempSync(join(tmpdir(), "manut-shop-jobs-7th-"));
    try {
      const registerSrc = readFileSync(join(REPO_ROOT, "packages/shop-jobs/src/register.ts"), "utf8");
      const patchedRegister = registerSrc.replace(
        "} as const satisfies JobRegister;",
        `  faq_page: {\n    input: "topic",\n    capability: "draft_posts",\n    maxOutputTokens: 2000,\n    makes: "file",\n    startedFrom: ["chat", "admin"],\n    icon: "post",\n    place: "api",\n  },\n} as const satisfies JobRegister;`,
      );
      expect(patchedRegister).toContain("faq_page:");
      writeFileSync(join(dir, "register.ts"), patchedRegister, "utf8");

      const indexSrc = readFileSync(join(REPO_ROOT, "packages/shop-jobs/src/index.ts"), "utf8").replace(
        'from "@manut/member-grants"',
        `from ${JSON.stringify(join(REPO_ROOT, "packages/member-grants/src/index"))}`,
      );
      writeFileSync(join(dir, "index.ts"), indexSrc, "utf8");

      const basePaths: Record<string, string[]> = {
        "@manut/shop-jobs": [join(dir, "index.ts")],
        "@manut/member-grants": [join(REPO_ROOT, "packages/member-grants/src/index.ts")],
        "@manut/approval-core": [join(REPO_ROOT, "packages/approval-core/src/index.ts")],
        "@manut/shop-memory": [join(REPO_ROOT, "packages/shop-memory/src/index.ts")],
        "@manut/format": [join(REPO_ROOT, "packages/format/src/index.ts")],
        "@manut/character-agents": [join(REPO_ROOT, "packages/character-agents/src/index.ts")],
        "@manut/mask-secrets": [join(REPO_ROOT, "packages/mask-secrets/src/index.ts")],
        "@manut/people-rules": [join(REPO_ROOT, "packages/people-rules/src/index.ts")],
        "@manut/routine-rules": [join(REPO_ROOT, "packages/routine-rules/src/index.ts")],
        "@manut/machine-client": [join(REPO_ROOT, "packages/machine-client/src/index.ts")],
      };

      // 1. Real web drafts word file + web types fail ONLY on drafts.ts missing faq_page.
      const webConfigMissing = join(dir, "tsconfig.web-missing.json");
      writeFileSync(
        webConfigMissing,
        JSON.stringify({
          compilerOptions: {
            target: "ES2024",
            module: "ESNext",
            moduleResolution: "Bundler",
            lib: ["ES2024", "DOM"],
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            paths: basePaths,
          },
          files: [
            join(REPO_ROOT, "apps/web/src/api/types.ts"),
            join(REPO_ROOT, "apps/web/src/ops/words/drafts.ts"),
          ],
        }),
        "utf8",
      );
      const webMissing = runTsc(webConfigMissing);
      expect(webMissing.ok).toBe(false);
      expect(webMissing.output).toContain("drafts.ts");
      expect(webMissing.output).toContain("Property 'faq_page' is missing");
      expect(webMissing.output).not.toContain("api/types.ts");

      // 2. Real agent-prompts word map fails ONLY on missing faq_page.
      const promptsConfigMissing = join(dir, "tsconfig.prompts-missing.json");
      writeFileSync(
        promptsConfigMissing,
        JSON.stringify({
          compilerOptions: {
            target: "ES2024",
            module: "ESNext",
            moduleResolution: "Bundler",
            lib: ["ES2024", "DOM"],
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            paths: basePaths,
          },
          files: [join(REPO_ROOT, "packages/agent-prompts/src/index.ts")],
        }),
        "utf8",
      );
      const promptsMissing = runTsc(promptsConfigMissing);
      expect(promptsMissing.ok).toBe(false);
      expect(promptsMissing.output).toContain("packages/agent-prompts/src/index.ts");
      expect(promptsMissing.output).toContain("Property 'faq_page' is missing");

      // 3. Real desktop icon map (`apps/desktop/src/runtime/http/work.ts`) has ZERO errors of its own
      //    (only transitive @manut/agent-prompts word map reports missing faq_page).
      const desktopConfigMissing = join(dir, "tsconfig.desktop-missing.json");
      writeFileSync(
        desktopConfigMissing,
        JSON.stringify({
          compilerOptions: {
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "Bundler",
            lib: ["ES2022", "DOM", "DOM.Iterable"],
            jsx: "react-jsx",
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            paths: basePaths,
          },
          files: [join(REPO_ROOT, "apps/desktop/src/runtime/http/work.ts")],
        }),
        "utf8",
      );
      const desktopMissing = runTsc(desktopConfigMissing);
      expect(desktopMissing.output).not.toContain("runtime/http/work.ts");
      if (!desktopMissing.ok) {
        expect(desktopMissing.output).toContain("packages/agent-prompts/src/index.ts");
      }

      // 4. Real API chat-jobs prompt word map fails ONLY on chat-jobs.ts missing faq_page (not on JOBS or readJobAnswer).
      const apiChatJobsSrc = readFileSync(join(REPO_ROOT, "apps/api/src/chat-jobs.ts"), "utf8");
      const chatJobsLine = apiChatJobsSrc.match(/const JOB_PROMPT_LINES: Readonly<Record<ChatJobKind, string>> = \{[\s\S]*?\n\};/);
      expect(chatJobsLine).not.toBeNull();
      const chatJobsCheckFile = join(dir, "chat-jobs-words.ts");
      writeFileSync(
        chatJobsCheckFile,
        `import type { ChatJobKind } from "@manut/shop-jobs";\n${chatJobsLine![0]}\nexport { JOB_PROMPT_LINES };\n`,
        "utf8",
      );
      const chatJobsConfigMissing = join(dir, "tsconfig.chatjobs-missing.json");
      writeFileSync(
        chatJobsConfigMissing,
        JSON.stringify({
          compilerOptions: {
            target: "ES2024",
            module: "ESNext",
            moduleResolution: "Bundler",
            lib: ["ES2024"],
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            paths: basePaths,
          },
          files: [chatJobsCheckFile],
        }),
        "utf8",
      );
      const chatJobsMissing = runTsc(chatJobsConfigMissing);
      expect(chatJobsMissing.ok).toBe(false);
      expect(chatJobsMissing.output).toContain("Property 'faq_page' is missing");

      // 5. Adding ONLY the words for faq_page in drafts.ts, agent-prompts, and chat-jobs makes all word files
      //    plus unmodified web types and desktop work.ts compile cleanly.
      const patchedDrafts = readFileSync(join(REPO_ROOT, "apps/web/src/ops/words/drafts.ts"), "utf8")
        .replaceAll("../../api", join(REPO_ROOT, "apps/web/src/api"))
        .replaceAll("../../format", join(REPO_ROOT, "apps/web/src/format"))
        .replaceAll("./audit", join(REPO_ROOT, "apps/web/src/ops/words/audit"))
        .replaceAll("./errors", join(REPO_ROOT, "apps/web/src/ops/words/errors"))
        .replaceAll("./helpers", join(REPO_ROOT, "apps/web/src/ops/words/helpers"))
        .replace('price_sheet: "Price list",', 'price_sheet: "Price list",\n  faq_page: "FAQ page",');
      const draftsFixedFile = join(dir, "drafts-fixed.ts");
      writeFileSync(draftsFixedFile, patchedDrafts, "utf8");

      const patchedPrompts = readFileSync(join(REPO_ROOT, "packages/agent-prompts/src/index.ts"), "utf8")
        .replaceAll("./answerStyle", join(REPO_ROOT, "packages/agent-prompts/src/answerStyle"))
        .replaceAll("./characterPrompt", join(REPO_ROOT, "packages/agent-prompts/src/characterPrompt"))
        .replace('daily_summary: "a summary of yesterday\'s sales",', 'daily_summary: "a summary of yesterday\'s sales",\n  faq_page: "an FAQ page",');
      const promptsFixedFile = join(dir, "prompts-fixed.ts");
      writeFileSync(promptsFixedFile, patchedPrompts, "utf8");

      const chatJobsFixedFile = join(dir, "chat-jobs-words-fixed.ts");
      writeFileSync(
        chatJobsFixedFile,
        `import type { ChatJobKind } from "@manut/shop-jobs";\n${chatJobsLine![0].replace(
          'daily_summary: \'"daily_summary": sum up yesterday\\\'s sales, and never another day\\\'s.\',',
          'daily_summary: \'"daily_summary": sum up yesterday\\\'s sales, and never another day\\\'s.\',\n  faq_page: \'"faq_page": write an FAQ page.\',',
        )}\nexport { JOB_PROMPT_LINES };\n`,
        "utf8",
      );

      const fixedPaths: Record<string, string[]> = {
        ...basePaths,
        "@manut/agent-prompts": [promptsFixedFile],
      };

      const fixedConfig = join(dir, "tsconfig.fixed.json");
      writeFileSync(
        fixedConfig,
        JSON.stringify({
          compilerOptions: {
            target: "ES2024",
            module: "ESNext",
            moduleResolution: "Bundler",
            lib: ["ES2024", "DOM", "DOM.Iterable"],
            jsx: "react-jsx",
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            paths: fixedPaths,
          },
          files: [
            join(REPO_ROOT, "apps/web/node_modules/vite/client.d.ts"),
            join(REPO_ROOT, "apps/web/src/api/types.ts"),
            join(REPO_ROOT, "apps/desktop/src/runtime/http/work.ts"),
            draftsFixedFile,
            promptsFixedFile,
            chatJobsFixedFile,
          ],
        }),
        "utf8",
      );
      expect(runTsc(fixedConfig)).toEqual({ ok: true, output: "" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
