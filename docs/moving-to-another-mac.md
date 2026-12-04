# Moving the work to another Mac (4 Dec 2026: the Mac Studio to the MacBook Pro)

On 4 Dec the owner moved the whole operation (the lead, the helpers, the schedulers and dev deploys) from the Mac
Studio to the MacBook Pro: "Move everything to the MacBook Pro". Everything that matters is on GitHub: the code, every
item's branch and pull request, the plan, this handoff, the briefs (`docs/briefs/`) and, since 4 Dec, the lead's own
scripts (`.claude/skills/lead-merge/scripts/`). What stays behind on the Mac Studio is only working state: Claude
sessions' transcripts, `/tmp/lead-cc` (briefs as sent, reports, merge messages) and helpers' worktrees, whose work is
pushed before the Mac Studio stops.

## On the MacBook Pro, in order (about 30 minutes, most of it waiting)

1. **Tools.** Homebrew (brew.sh), then `brew install gh node pnpm rustup` and `rustup-init -y`; Xcode from the App
   Store (the iPhone app needs it; the rest needs only `xcode-select --install`); Paradev, signed in, which brings
   `claude`. Open a new Terminal afterwards.
2. **GitHub.** `gh auth login`: GitHub.com, HTTPS, log in with the browser, as KunanonJ.
3. **The setup script.** It clones the repository to `~/Developer/manut-ai`, makes the lead's worktree on alpha
   (`~/.t3/worktrees/manut-ai/lead`), installs dependencies, makes one worktree per item in flight, prepares the helper
   accounts' folders and `/tmp/lead-cc`, and lists what is left:

   ```
   gh api 'repos/mygogocash/manut-ai/contents/.claude/skills/lead-merge/scripts/new-mac.sh?ref=alpha' --jq .content | base64 -d > /tmp/new-mac.sh && bash /tmp/new-mac.sh
   ```

   Run it again after installing anything it says is missing; it skips what is done.
4. **Claude accounts.** The lead runs on your own account (the one this conversation used, sub3): start `claude` once
   in the lead's worktree and `/login`. Each helper account the script names (sub2, sub20, sub5): the command it
   prints, then `/login` with that account, trust the folder, `/exit`. Never Fronk's accounts. sub2 is at its weekly
   limit until 4 Dec 21:00 UTC (5 Dec, 4am Bangkok) and sub4 until 6 Dec, 5am Bangkok; `it` refuses; sub6 is the same
   person as sub20.
5. **Cloudflare, for dev deploys.** `cd ~/.t3/worktrees/manut-ai/lead/apps/api && ./node_modules/.bin/wrangler login`.
   If you have more than one Cloudflare account, pick the one with `manut-api-dev`.
6. **Optional:** Tailscale on the MacBook Pro, so the Mac Studio and the phone reach it as before.
7. **Start the lead:** `cd ~/.t3/worktrees/manut-ai/lead && claude`, and paste the first message below.

## The new lead's first message

> You are the lead for Manut AI on this MacBook Pro, taking over from the leads that ran on the Mac Studio until
> 4 Dec 2026. Read `CLAUDE.md`, then `docs/handoff.md` ("Now"), `docs/moving-to-another-mac.md` (the standing rules
> below), `.claude/skills/lead-merge/SKILL.md` and `docs/briefs/README.md`. Then tell me what is in flight, what is
> waiting on me, and what you will start, and carry on: one pull request per ticket into alpha, merged on green CI,
> helpers on the other signed-in Claude accounts with `claude-run.sh`, the plan, the handoff and the issues kept up.

## Standing rules the Mac Studio's leads kept outside the repository

These were in the leads' own memory on the Mac Studio; the new lead starts without it.

- **Accounts.** Helpers run on other people's Claude accounts with `claude-run.sh`, never on the lead's own (a helper
  there stops the lead at the same limit), and never on Fronk's (`~/.claude-fronk*`; the owner, 1 Dec). Limits are per
  person, not per folder: check who a folder is by comparing a hash of `oauthAccount.emailAddress` in its
  `.claude.json`, never printing the email. Until sub2 is back (4 Dec 21:00 UTC), new helpers run on Sonnet, Opus only
  for design and safety items (the owner, 4 Dec).
- **Helpers run unattended** (`--permission-mode dontAsk`): a command the permission check would ask about is refused,
  inline interpreters that write files among them; the helper skill says so.
- **No Codex** (retired by the owner, 1 Dec) and no credit refills.
- **One pull request per ticket into alpha**, merged on green CI (`merge-disjoint.sh` when alpha changed only other
  files since the item's base, `docs/decisions/2026-12-03-disjoint-merges.md`; the owner kept it). `main` gets alpha
  through promote-alpha's release pull requests, merge commits only; Claude never merges into `main`
  (`.claude/settings.json` refuses it), and the owner's click is the fallback.
- **CodeRabbit** reviews every pull request: treat it as a reviewer, fix what is right, answer what is not; never
  change its settings. **Qodo** too.
- **CodeQL dismissals** are delegated: file a request (`create_request=true`), which the owner approves.
- **Containers:** Colima if Docker or Linux is needed, never OrbStack (paid for business; the owner, 2 Dec).
- **Commands run without asking** on the owner's Macs (the owner, 30 Nov), the always-ask list in `CLAUDE.md` still
  holds.
- **GitHub stays on the Free plan** (the owner, 3 Dec): 20 jobs at once, 5 on macOS, so CI queues; order merges so no
  run is wasted.

## The lead's scripts (`.claude/skills/lead-merge/scripts/`)

`claude-run.sh` starts a helper on an account; `claude-resume.sh` resumes one by its session id; `merge-disjoint.sh`
merges an item into the lead's alpha without a second CI run when it may (and installs dependencies when a merge
changes them); `merge-queue.sh` merges several in turn; `day-scheduler.py` resumes helpers stopped by an account's
limit on a free account (`/tmp/lead-cc/day-helpers.txt` lists them, `/tmp/lead-cc/day-accounts.txt` the accounts);
`watch-helpers.sh` prints a line when a helper's run ends, for a Monitor. Each finds its siblings beside itself, and the
worktrees under `~/.t3/worktrees/manut-ai` (`WORKTREES`, `LEAD_WORKTREE` to change that).
