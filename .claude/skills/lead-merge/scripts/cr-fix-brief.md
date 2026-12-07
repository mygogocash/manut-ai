# Item @ITEM@: answer CodeRabbit's review on pull request #@PR@

Read `.claude/skills/helper/SKILL.md` first and follow it. You work only in this worktree, on the pull request's own branch;
merge origin/alpha first if it is behind.

List CodeRabbit's open review threads on #@PR@:
`gh api graphql -f query='{repository(owner:"mygogocash",name:"manut-ai"){pullRequest(number:@PR@){reviewThreads(first:100){nodes{id isResolved isOutdated path line comments(first:5){nodes{author{login} body}}}}}}}'`
(only unresolved, not outdated threads whose first comment is CodeRabbit's), and its review bodies' "Outside diff" comments.

For each: if it is a real bug or a broken rule from CLAUDE.md, fix it with a test that fails before the fix. If it is wrong,
a matter of taste, or against this repo's rules (reuse, comments in full sentences, money in satang, approvals through
packages/approval-core), do not change the code; reply on the thread in one or two sentences saying why. Then resolve the
thread (`gh api graphql -f query='mutation{resolveReviewThread(input:{threadId:"<id>"}){thread{isResolved}}}'`). Never weaken
an approval, a secret's handling or a test to satisfy a comment.
Fix the class, not the instance: CodeRabbit finds the siblings of a mistake in its next review, so for each finding
search the whole diff for the same mistake and fix every case in this push. The patterns it finds most here, and how to
write each, are in `.claude/rules/coderabbit-*.md` (the coderabbit-standard skill, item crstd). If your worktree has
no such files yet, read them with `git show origin/chore/coderabbit-standard:.claude/rules/coderabbit-standard.md`, or
from alpha once that item has merged. Name the rule in your reply.
Never answer a real bug with "its own item" or "later": the owner wants every real finding fixed on this pull request
(5 Dec 2026), however much it touches. A security finding is always fixed here.

Run the test files you touched, `pnpm lint`, `pnpm --config.verify-deps-before-run=false typecheck`, and the Rust tests if
you changed Rust. Commit, push, comment `@coderabbitai review` on #@PR@, and end at once with a short report: what you
fixed, what you answered and why. Do not wait for CI or for CodeRabbit.
