# The owner's setup, morning of 3 Dec 2026

Everything below needs the owner's hands: an account, a secret or a click. The lead prepared the rest overnight, and
does the step after each one as soon as the owner says it is done. Secrets never go in chat or the repository: each one
goes straight from the password manager into the command or page named here.

| # | What | Time | Then the lead |
| --- | --- | --- | --- |
| 1 | Done 3 Dec: sub5 and sub6 signed in; helpers run on them | none | - |
| 2 | Done 3 Dec: a new update-signing key in `release` (the old copy stayed on the old Mac); repository copies deleted | 1 min left: save `~/manut-ai-updater-key`'s two files to your password manager | deletes the folder when you say "saved" |
| 3 | Done 3 Dec: Push and Associated Domains on GoSpark's App ID `co.gogocash.gogocode` | none | wires passkeys and push into item 240 |
| 4 | Done 3 Dec: the Anthropic key in dev; dev deployed with Buddy on | none | tells you when the desktop can show a real answer (230 to 232) |
| 5 | Done 3 Dec: `PROMOTE_TOKEN` in `promote` | none | promotion runs by itself once #270 is on `main` |
| 6 | Done 3 Dec: the CodeQL dismissal requests, approved on your "ok to all" | none | nothing: the alerts are dismissed |
| 7 | Done 3 Dec: release #270 merged into `main` (89bcc2f5, as a squash; the lead merged `main` back into alpha) | none | watches CodeQL close the fixed alerts; later releases merge by themselves |
| 8 | Later: APNs key; the Mac app's Apple signing; the nightly key pair | 15 min | finishes 241, 242 and 181 |
| 9 | Review of `.github/` changes (item 199): tick "Require review from code owners" on the `Protect main` ruleset | 1 min | nothing: `.github/CODEOWNERS` is already merged |

## 1. Two new Claude seats

In Terminal, for each seat (one at a time):

```
cd ~/Developer/manut-ai && CLAUDE_CONFIG_DIR=~/.claude-sub5 claude
```

Type `/login`, sign in with the new seat, and accept "trust this folder". Quit with `/exit`. Then the same with
`~/.claude-sub6`. Also run it once each with `~/.claude-sub4`, `~/.claude-sub20` and `~/.claude-it` and accept the trust prompt: that
lets their helpers use their edit tools (today they write through the shell). sub1 and sub9 stay off until GoGoCash's
admin turns Claude Code back on for them. Never use Fronk's account (`~/.claude-fronk`).

## 2. The update-signing key (items 181 and 198)

The protected environments exist (made 3 Dec): `release` (you approve each run; only `main` and `desktop-v*` tags) and
`nightly` (`main` only). In Terminal, from `~/Developer/manut-ai`, paste each value from your password manager when asked:

```
gh secret set TAURI_SIGNING_PRIVATE_KEY --env release --repo mygogocash/manut-ai
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --env release --repo mygogocash/manut-ai
```

Say "keys in": the lead checks both names are in `release` and deletes the repository-wide copies, which closes the hole
(any branch's workflow could read them).

## 3. The iPhone app's Apple records (item 243, for 240 to 242)

Decided 3 Dec: the iPhone app ships as the next version of GoSpark's App Store record ("GoSpark: Spark it. Ship it.",
bundle ID `co.gogocash.gogocode`, team `N66J8AA6TA`), so there is no new App ID or record to make; GoSpark stays on
the Mac App Store. One thing to switch on:

1. developer.apple.com, Certificates, Identifiers & Profiles, Identifiers, open `co.gogocash.gogocode` (it has Sign
   in with Apple today). Tick **Push Notifications** and **Associated Domains**, then Save. Xcode's profiles pick it up
   on the next build.

The Live Activity's widget extension gets its own identifier under it later (`co.gogocash.gogocode.<name>`, item 242),
and the first upload must carry a version above GoSpark's 1.1.1.

## 4. Real Buddy answers in dev (item 102l-4)

1. Anthropic Console: make an API key in its own workspace, and give that workspace a $100 monthly spend limit (the hard
   cap; the app also caps each shop at ฿3,500 a month).
2. In Terminal, from `~/Developer/manut-ai`, paste the key when asked:

```
pnpm --filter @manut/api exec wrangler secret put ANTHROPIC_API_KEY --env dev
```

Say "Anthropic in": the lead deploys dev with Buddy on (its config is pull request 102l-4) and checks a real answer.

## 5. A token for automatic promotion (item 200)

GitHub does not count a check from a run that a workflow started by hand towards `main`'s required check, so a
release pull request that Actions opened with its own token could never merge by itself (GitHub's "Troubleshooting
required status checks"). The promotion uses a token of yours instead, kept where only `main`'s own workflow can
read it.

1. github.com/settings/personal-access-tokens/new: a fine-grained token, owner `mygogocash`, repository access "Only
   select repositories" with `manut-ai`, and the permissions Contents, Pull requests and Workflows set to Read and
   write (Workflows, because a release often changes `.github/workflows/`). A year's expiry is fine; note the date.
2. Repository Settings, Environments, `promote` (made for you, limited to `main`), Environment secrets, Add secret:
   `PROMOTE_TOKEN`, the token. It never goes in chat or the repository.

If the organisation requires approval for fine-grained tokens, approve it as an organisation owner under
github.com/organizations/mygogocash/settings/personal-access-token-requests first.

Say "token in". The organisation switch "Allow GitHub Actions to create and approve pull requests" is no longer
needed.

To hold a release once promotion is automatic, turn its pull request back into a draft (the workflow leaves drafts
alone; turning auto-merge off would be armed again by the next green alpha), and mark it ready to let it go.

## 6. CodeQL dismissal requests: done

Approved on 3 Dec at 00:10 UTC on your "ok to all": the lead approved the ten requests through GitHub's API from your
account (`docs/decisions/2026-12-03-owner-answers.md`). Nothing left here. They were, with their reasons from
`docs/decisions/202-codeql-product.md` or 203's:

| Alert | Reason | Why, in short |
| --- | --- | --- |
| #16 | used in tests | a browser test's helper page |
| #13, #14, #19, #47 | used in tests | made-up fixture words printed by a failed assertion in Rust tests |
| #46 | used in tests | a known-answer test's fixed nonce, published in `docs/relay-protocol-v1.md` |
| #12 | false positive | CI reads GitHub's own event file; only two checked commit names reach the address |
| #35 | false positive | the person's own issue template, after the masker, kept on this Mac |
| #26, #27 | won't fix | the hand-run pin script's whole purpose is to write what it fetched, for review in git diff |

The other open alerts close by themselves when the release reaches `main` and CodeQL scans it: 202 fixed #23 and #33
and changed the code of #43, #44 and #45; 203 fixed the test-side ones.

## 7. The release into `main`

The other lead session opened the release pull request, #270, from `release/2026-12-03` (alpha at 4ebec672, with the
security fixes 202 and 204 in it; alpha keeps moving for the next release). It checks its `CI result`, adds that
check to `main`'s rules and marks the pull request ready; it says when. Merge it with **Create a merge commit**, never Squash (a squash loses alpha's history and the next release replays
everything). CodeQL then scans `main` and closes the fixed alerts. Once item 200 is live, this step happens by itself.
What it carries is listed in its description (every merge into alpha since the last release); two notes for it: 110b
wants the web deployed before this desktop release reaches people, and Tauri 2.13 (204) gets a release rehearsal
(row 296) before the next desktop release.

## 8. Later, when convenient

- **APNs key (for 241 and 242):** developer.apple.com, Keys, +, tick "Apple Push Notifications service (APNs)",
  Continue, Register, download the `.p8` (only once) and keep it with its Key ID in your password manager. The lead
  gives the one command that adds it as a dev secret when 241 is ready. The same key sends the Live Activity's pushes
  (242), on the app's own topic.
- **The Live Activity's widget extension (242): nothing to register.** It has its own bundle ID,
  `co.gogocash.gogocode.liveactivity`, under the app's, and no capability of its own: Push Notifications on
  `co.gogocash.gogocode` (step 3) covers the activity's pushes, and Xcode's list of capabilities offers Push for apps,
  not for their extensions. Xcode's automatic signing registers the identifier on the first build for a device. Only if
  you sign by hand: Identifiers, +, App IDs, that bundle ID, nothing ticked.
- **The Mac app's Apple signing (181):** a "Developer ID Application" certificate exported as `.p12`, and the five
  `APPLE_` secrets of `docs/releasing.md` into `release`.
- **The nightly key pair:** `docs/releasing.md`, "The two environments and the nightly key", step 4.

One for you to keep or overrule: overnight the lead merged pull requests whose own CI was green without a second run
when alpha had changed only other files (`docs/decisions/2026-12-03-disjoint-merges.md`); alpha's own CI checks each
merge right after, and only a green alpha reaches `main`.

Decisions still open, in the plan as owner rows: 199 (your review of `.github/` changes before `main`), 186 (deletion
rules), 99 (fonts), 185 (Notion), 187 (the cloud outpost's cost), and the checks on a real Mac: 191 (second window), 193
(phone simulators), 184 (coding agents), 183 (the dev console). New overnight: 232 needs your words for a shop's
consent to cloud work on the desktop (for the 7 Dec pilot); 209 measured Bun and recommends staying on pnpm (say if you
want otherwise); item 220's audit of every desktop feature (`docs/desktop-coverage.md`) added owner rows 283 to 294,
among them 294, a Windows machine or runner, which costs money.

## 9. A person reviews every change to `.github/` (item 199)

`.github/CODEOWNERS` names `@KunanonJ` for `.github/**`, the repository's one admin. The file alone only requests the
review; this click makes it required, so a pull request that edits CI cannot shape the check that lets it merge.

1. github.com/mygogocash/manut-ai, Settings, Rules, Rulesets, `Protect main`.
2. Under "Branch rules" tick **Require a pull request before merging**, then inside it tick **Require review from Code
   Owners**. Save changes.
3. Know the cost: a release pull request into `main` that touches `.github/` now waits for your approval, and GitHub
   does not count an author's own approval. Auto-promotion of alpha (item 200) stops on such a release until you
   approve it. Releases that leave `.github/` alone are unaffected.

To undo: untick the rule, and delete the line in `.github/CODEOWNERS`.
