# Moving the work to another Mac (4 Dec 2026 to the MacBook Pro, 10 Dec back to the Mac Studio)

The first sections below are the move of 4 Dec. The move back of 10 Dec, and what `new-mac.sh` did not cover then, is the
last section: read it first when the destination already holds an old clone.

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

## The move back of 10 Dec 2026: the MacBook Pro to the Mac Studio

The owner, 10 Dec: "i want to move this project from macbook pro to mac studio to continue development". The lead's T3
Code thread moved with its conversation. The rest was set up again on the Mac Studio, which still held its clone and
worktrees from before 4 Dec. In order:

1. **Before the move, on the MacBook Pro.** Commit and push every helper's work, unfinished work too, marked so in its
   commit message (rfc7a's half-done move went up that way). Stop the merge queue between two merges. Put the lead's
   memory notes in the thread handoff's note: they live in `~/.claude/projects/<project>/memory` on the Mac that wrote
   them, and nothing carries them otherwise.
2. **T3 Code on the destination.** The thread move failed with "git rev-parse failed" while the Mac Studio had no T3
   Code project for `~/Developer/manut-ai`, and again until that clone held the commit the thread was on: the clone was
   3,801 commits behind, so a `git fetch origin` there came first. A fetch changes no checked-out file.
3. **The lead's worktree.** `new-mac.sh` makes `~/.t3/worktrees/manut-ai/lead` only when that folder is missing, and
   then pulls in it. On the Mac Studio the folder was there with its git link gone (its admin folder was pruned before
   4 Dec, so `git -C <folder> status` said "not a git repository"), as were fifteen old `cc-item*` folders. The old
   `lead` was renamed `lead.orphan-2026-12-04`, not deleted, and the others were left alone. The clone's own checkout
   held `alpha`, which a second worktree cannot take, so it went to a detached head and `alpha` was fast-forwarded
   without a checkout (the fetch refuses anything but a fast-forward):
   ```
   git -C ~/Developer/manut-ai checkout --detach
   git -C ~/Developer/manut-ai fetch origin alpha:alpha
   git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/lead alpha
   ```
   then `pnpm install --frozen-lockfile` in the new `lead`.
4. **The items' worktrees.** `new-mac.sh` names them `pr<N>-<branch>`, and `finish-item.sh` merges only from a folder
   named `cc-item…`, so they were made by hand, one per open pull request the queue would take:
   `git -C ~/Developer/manut-ai worktree add --track -b <branch> ~/.t3/worktrees/manut-ai/cc-item<id>-<name> origin/<branch>`,
   then `pnpm install --frozen-lockfile --prefer-offline` in each. Where the clone already has a local branch of that
   name, `-b` stops with "a branch named ... already exists": compare it with `origin/<branch>` first
   (`git log --oneline origin/<branch>..<branch>` lists commits only the local one has), keep any such commits, and add
   the worktree from the local branch without `-b`, as `new-mac.sh` does:
   `git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item<id>-<name> <branch>`.
5. **`/tmp/lead-cc`.** Made private (mode 700) with `claude/`, `briefs/` and `merge-msgs/` inside, the detached
   `alpha-sync` checkout that `github-backlog.py` runs from (step 3 of the `lead-merge` skill), and the queue started
   again from the lead's worktree:
   `LEAD_WORKTREE=$HOME/.t3/worktrees/manut-ai/lead CR_GATE=off nohup bash $HOME/.t3/worktrees/manut-ai/lead/.claude/skills/lead-merge/scripts/pipeline-q.sh > /tmp/lead-cc/pipeline-q.out 2>&1 < /dev/null &`,
   with entries added by `q-add.sh`. Before starting it, alpha's own run on its newest head must be finished and green
   (`gh run list --branch alpha --limit 3`): `merge-merged.txt`, the record of an alpha head merged with no run of its
   own, stays on the old Mac, and without it a fresh queue would not wait for that run before merging another entry
   the same way. Copy the file over, or wait for that run. The queue writes a merge message for an entry that has none
   in `merge-msgs/`, saying what checked it: with `CR_GATE=off` it says CodeRabbit's review was not waited for, never
   that its findings were answered. Write the message yourself for anything more to say.
6. **Claude accounts.** Each folder was asked for a one-word reply with `claude -p`, and the hashes of their sign-ins
   compared. Only `~/.claude-info` answered; the other ten folders refused with "Your organization has disabled Claude
   subscription access for Claude Code", so helpers ran on `info` alone, two at a time. The lead's thread runs on an
   account no helper uses.
7. **Disk.** The Mac Studio was 98% full, with 22 GB free. Rust builds there share
   `~/Library/Caches/manut-ai-cargo-target` instead of one folder per item, and only one runs at a time.

`new-mac.sh` itself is unchanged: steps 3 and 4 are what it would need to do, and it has no tests yet to change it
against.

### After a reboot (10 Dec 2026, 21:30)

The Mac Studio reset itself (`Boot faults: wdog` in `/Library/Logs/DiagnosticReports/ResetCounter-*`) while two helpers'
cargo builds ran at once with the disk at 98%. A reboot clears `/tmp`, so `/tmp/lead-cc` went (the queue's files,
`merge-merged.txt` among them, the briefs, the reports, `alpha-sync`), and every helper and the queue stopped. What the
helpers had written was still in their worktrees, committed or not. To carry on:

1. Make `/tmp/lead-cc` again as in step 5, after `git -C ~/Developer/manut-ai worktree prune` drops the lost
   `alpha-sync`, and check alpha's newest run is green before starting the queue (step 5 says why).
2. Resume each helper with its own context rather than start it again: its session is the newest `.jsonl` in
   `~/.claude-info/projects/<its worktree's path, each / as ->/`, and `claude -p --resume <session id>` in its worktree,
   with `CLAUDE_CONFIG_DIR` and the flags of `claude-run.sh`, continues it. Tell it the Mac reset and to read
   `git status` first.
3. One Rust build at a time from then on: every cargo command runs through `lockf -k /tmp/lead-cc/cargo.lock` (the
   `helper` skill).
