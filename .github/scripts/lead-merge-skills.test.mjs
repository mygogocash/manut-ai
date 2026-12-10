// The orchestrator's, QA, Codex review and CodeRabbit skills' tests.
// Split out of lead-merge.test.mjs so that node --test runs it in a process of its own, beside the others (rfc2).
import "../../.claude/skills/stacked-items/scripts/stacked-items.test.mjs";
import "../../.claude/skills/qa-pass/scripts/qa-pass.test.mjs";
import "../../.claude/skills/codex-review/scripts/codex-review.test.mjs";
import "../../.claude/skills/coderabbit-standard/scripts/coderabbit-standard.test.mjs";
