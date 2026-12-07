# Sort CodeRabbit's findings into root causes

You are analysing CodeRabbit's review findings on the Manut AI monorepo. The stack is a pnpm monorepo:
- a Tauri 2 desktop app in `apps/desktop`, with its Rust in `src-tauri`;
- a React web app in `apps/web`;
- a phone app in `apps/phone`;
- a shared React package in `packages/mobile-ui`;
- a Cloudflare Workers API with Durable Objects in `apps/api`;
- shell, Python and Node scripts in `.claude/skills` and `.github`.

The goal is to learn what CodeRabbit keeps flagging, so code is written to its standard before it is reviewed. This is
pattern analysis of review data, not a code review: do not review any code yourself.

Input: `@TSV@`, one line per finding, tab-separated: pull request, severity, category, area, title. A security finding's
title is "<kind> — <specific title>". Read the whole file in chunks.

The previous study is `.claude/skills/coderabbit-standard/reference/@PREVIOUS@`, and the rules that answer it are in
`.claude/rules/coderabbit-*.md`.

1. Build a taxonomy of 12 to 18 recurring root causes: the mistake in how the code was written, not the symptom. Start
   from the previous study's patterns, and merge, split or add as the data says.
2. Assign every line to exactly one pattern, or to "other". Give each pattern's count and its number of Major findings.
3. For each pattern, give:
   - a one-sentence definition;
   - three representative titles quoted exactly, with their pull request numbers;
   - where it clusters;
   - two to four "write it this way" rules for this stack.
4. Write a short section on the security findings: each kind, the code that drew it, and the rules.
5. Rank the ten rules that would have prevented the most findings, with counts.
6. Compare with the previous study. Say which patterns grew or shrank, and whether a rule in `.claude/rules/` was in
   force yet still drew findings (name the rule).

Write the result to `@OUT@` as Markdown, in plain full sentences. Reply with a summary under 400 words: the patterns with
their counts, the top ten rules, and what changed since the previous study. Edit no other file, and run no git or gh.
