# Releasing the desktop app

How the desktop app is built, signed, put into a draft release and updated in place. The workflow is
`.github/workflows/release-desktop.yml`; its rules are pinned by `.github/scripts/release-desktop.test.mjs`. The first
releases were Mac only (`docs/decisions.md`, 25 Nov 2026); from 27 Nov 2026 the draft also holds a Linux AppImage and
.deb and a Windows installer, both unsigned (`docs/decisions/111-licence-and-channels.md`). The nightly channel is
`.github/workflows/nightly-desktop.yml` (below). Release notes start from `docs/release-notes-template.md`. Since item
141 every job that reads a signing secret names a GitHub Environment (`release` or `nightly`) that holds it, and the
nightly signs with a key of its own ("The two environments and the nightly key", below).

## Cutting a release

The API goes first. A desktop is built against the API the shops run, and an older API refuses what a newer desktop
sends. Since item 320 (4 Dec 2026) the desktop writes the note head `[Manut AI: a note to Manut]`, which an API from
before that item answers with 400 `invalid_request`, so the owner's message that carries a note is refused. The API at
or after item 320 takes both heads; have it live, in dev and then in production, before step 1, and do not roll the API
back past it while a desktop that writes the new head is out. The nightly channel (below) builds `alpha` on its own and
the Deploy dev workflow is started by hand, so after item 320 reaches `alpha`, run Deploy dev before the next nightly is
cut, or an Alpha desktop's notes are refused by the dev API until it is.

1. Set the version in `apps/desktop/src-tauri/tauri.conf.json` (and `Cargo.toml` and `package.json`, which should match) and merge it.
2. Start the build, either way. Both cost macOS minutes, so do it once the version is final.
   - Push a tag that is exactly `desktop-v` and the version, for example `desktop-v0.1.0`. The run refuses a tag that
     does not equal `tauri.conf.json`'s version.
   - Or, on GitHub, Actions, "Release desktop", Run workflow, on `main`: the `release` environment refuses any other
     branch.

   Each job that names `release` waits for the owner's approval before it starts (the run shows "Waiting"; Review
   deployments, Approve and deploy): the two Mac builds, Linux and Windows, each as it comes up. Approve only a run you
   started.
3. The run builds Apple silicon and then Intel, one after the other, and makes one draft release `desktop-v<version>`
   holding a `.dmg` for each, the updater bundles, their `.sig` files and `latest.json`. Open the run's summary: it says
   "signed and notarized" or "UNSIGNED build" for each chip. The second build adds its files to the draft the first
   one made, and its chip to that draft's `latest.json`; that is why they do not run side by side. Then the Linux job
   adds an `.AppImage` (with its `.sig`) and a `.deb`, and the Windows job a `-setup.exe` (with its `.sig`), and each
   adds `linux-x86_64` or `windows-x86_64` to `latest.json`. Both are unsigned, and only run when the Mac job passed.
4. Download a `.dmg` from the draft and check it (below).
5. Publish the draft (Edit, Publish release). Nothing else publishes. From that moment `latest.json` is what installed
   apps are told, so Publish is the switch that sends an update to everyone.

Never publish a draft titled UNSIGNED as a full release: macOS warns on it and it is not notarized. An unsigned build
goes out only as a pre-release, on the owner's word, as 0.1.1 and 0.1.2 did (below).

## Unsigned pre-releases so far: 0.1.1 and 0.1.2

The owner chose on 25 Nov 2026 to offer early builds from GitHub before the Apple signing secrets exist. Both published
releases so far are unsigned pre-releases, and a signed build follows as the first full release:

- **0.1.0 (unpublished draft):** built from `desktop-v0.1.0` to prove the Mac workflow end to end, kept unpublished because
  its icon was still the placeholder "M".
- **0.1.1 (published pre-release, 25 Nov 2026):** Mac-only (`aarch64` and `x64`), unsigned, carrying the real app mark and
  signed for updates with the retired 25 Nov updater key (`C74B6B3F298928A7`).
- **0.1.2 (published pre-release, 3 Dec 2026, current download):** built unsigned at the owner's choice
  (`docs/decisions/296-desktop-0.1.2.md`) after moving the new updater key (`B63CC33A3F959336`) into the protected `release`
  environment (`docs/decisions/198-updater-key.md`). All four CI platform jobs ran under `tauri-action` 1.0 and published 13
  assets (`Manut.AI_0.1.2_aarch64.dmg`, `Manut.AI_0.1.2_x64.dmg`, both `.app.tar.gz` bundles with `.sig`, `amd64.AppImage`
  with `.sig`, `amd64.deb` with `.sig` (the `.deb` does not self-update), `x64-setup.exe` with `.sig`, and `latest.json`).

- **Opening an unsigned Mac build.** macOS does not open an unsigned app that was downloaded until the person allows it:
  open the `.dmg`, drag Manut AI to Applications, open it once (macOS says it could not verify the app), then System
  Settings, Privacy & Security, scroll to Security, Open Anyway, and confirm. It opens normally from then on, except that
  until builds are signed with a Developer ID macOS asks again for microphone, speech, Accessibility and screen-recording
  permissions after each new version. The release's notes on GitHub say this too.
- **Which file.** `aarch64` is for Apple silicon (M1 and later), `x64` for Intel Macs.
- **Updates.** GitHub's latest release is the newest one that is not a pre-release, so while only pre-releases exist
  the app's update check finds nothing and stays quiet. An app on 0.1.1 trusts only the retired 25 Nov updater key, so it
  must replace 0.1.1 with 0.1.2 by hand once. An app on 0.1.2 trusts key `B63CC33A3F959336` and will be offered the first
  full release (except the Linux `.deb`, which does not update in place).
- **Built-in API origin.** `MANUT_API_ORIGIN` is unset in GitHub Actions Variables, so 0.1.1 and 0.1.2 open on Practice
  with no built-in server address (`docs/decisions/305-self-serve-signup.md`).
- **Publishing a pre-release:** `gh release edit desktop-v<version> --draft=false --prerelease --latest=false`, with a
  title and notes written for the people who download it, after the checks below. Only the owner, or Claude when the
  owner said so for that release, publishes.
- **Checking the update files:** each `.sig` is a minisign signature by the key pinned in `tauri.conf.json` over its
  update bundle (`.app.tar.gz`, `.AppImage`, `-setup.exe`), and `latest.json` carries those signatures. For 0.1.0, 0.1.1
  and 0.1.2 every signature verified against the pinned key (`verify-release.mjs`).

## Where Linux and Windows are

Since 27 Nov 2026 (item 111, the owner's decision) every release run builds a Linux AppImage and `.deb` and a Windows NSIS
installer into the same draft, and all four platform jobs ran and uploaded into the unsigned pre-release `desktop-v0.1.2`
(3 Dec 2026). Important limits stay in place:

- **Not verified on real Linux or Windows hardware.** CI produced the `0.1.2` artifacts and `verify-release.mjs` checked
  their updater signatures, but neither the Windows installer nor the Linux AppImage or `.deb` has been installed or run
  on a real Windows or Linux machine.
- **No Windows or Linux keychain yet.** Own AI keys (Settings › Manut's AI) and Connected API sessions rely on the macOS
  Keychain today; on Windows and Linux the app reports that no usable keychain is available yet (plan item 190).
- **Windows is unsigned and not prioritized yet.** The Windows installer triggers SmartScreen until the owner buys a
  code-signing certificate (`docs/release-notes-template.md`), and on 4 Dec 2026 the owner deferred Windows and Android
  priority (plan items 190, 244 and 294).
- **The `.deb` does not self-update:** the updater uses the AppImage on Linux.

## The nightly channel

`.github/workflows/nightly-desktop.yml` builds `alpha`, the early-access branch, every night it changed since the last
nightly (its first job compares the branch with the commit named in the feed release's body). Until 2 Dec 2026 it built
`pilot/week-1`, which alpha replaced (item 195); both `alpha` and `main` now read `BRANCH: alpha` (see "When it runs"
below). It builds Apple silicon, Intel, Linux and
Windows, one after another, into a published prerelease `nightly-<date>`, with the version `<next patch>-nightly.<date>`
(so each nightly is newer than the stable version it follows). Only when all four built does a last job copy that release's `latest.json` into
`nightly.json` (checked by `.github/scripts/nightly.mjs`), upload it to the fixed prerelease tagged `nightly`, and write
the commit into that release's body.

The updater files are signed with the nightly's own key (item 141), never the stable one: the nightly builds whatever
`alpha` holds, Dependabot bumps merged on a green run included, and the build runs with the key in its
environment. The key is `NIGHTLY_SIGNING_PRIVATE_KEY` and its password, secrets of the `nightly` environment. Each
nightly build is made with the public half (the repository variable `NIGHTLY_UPDATER_PUBKEY`, checked by `nightly.mjs
updater`) and the nightly feed as its updater config, so it trusts only nightly files and reads only `nightly.json`.
With no such variable the run stops before building and says why, and the feed job refuses a night whose signatures name
another key. Nothing else is signed: no Apple secret is read, the Mac app is ad hoc, the Windows installer is unsigned.

- **The row in each build (items 141c and 111f).** Settings > Updates (a page of its own since item 326) shows the channel to people as Stable
  or "Alpha (early builds)", with a line in an owner's words: newer features sooner, may have rough edges, back to
  Stable any time. Inside, the channel is still named `nightly`, as are the workflow, the feed and the key. A build
  offers Alpha only when it was made holding the alpha key (below); one made without it offers Stable only, with a line
  directing people to the newest `nightly-<date>` release at
  [GitHub Releases](https://github.com/mygogocash/manut-ai/releases), and reads a previously kept Alpha as Stable.
  Alpha is off by default and is the person's own opt-in: choosing it opens the shared confirm card (`ui/ConfirmDialog`)
  once, and only "Use Alpha" turns it on. The choice is kept on this Mac. The App Store edition has no channel.
- **The two keys (item 111f).** Every desktop build pins both public halves at build time: the stable key from
  `tauri.conf.json` (the repository's file, read with `include_str!`, so a nightly's `--config` override does not change
  it) and the alpha key from `NIGHTLY_UPDATER_PUBKEY` given to the build. The release workflow passes the repository
  variable to every build step, after checking it with `nightly.mjs updater` in the Mac job; the nightly workflow passes
  the key its decide job checked. Not set: the build holds no alpha key. The page learns only the boolean
  `__MANUT_ALPHA_KEY__` (`vite.config.ts`); the key itself is baked into the shell (`option_env!`).
- **Which build it is.** The nightly workflow sets the Tauri version to `<next patch>-nightly.<date>`, which
  `vite.config.ts` turns into the boolean `__MANUT_NIGHTLY__` (Tauri CLI 2.12.6 [sets the override before the build hook](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.6/crates/tauri-cli/src/helpers/config.rs#L153-L160)).
  Since 111f it decides only the wording of going back to Stable. The page's `__manutNightly` and `__manutAlphaKey`
  stand-ins work only in dev and tests, never in a packaged build.
- **Checking.** Every check, Stable's too, goes through `check_update_channel` (`src-tauri/src/update_channel.rs`),
  because the plugin's page API can name neither an endpoint nor a key, and a nightly build's config names Alpha's.
  Stable reads `latest.json` under the newest published release and verifies with the stable key only; Alpha reads
  `https://github.com/mygogocash/manut-ai/releases/download/nightly/nightly.json` and verifies with the alpha key only
  (`UpdaterBuilder::pubkey`). A feed is never verified with the other channel's key. A build without the alpha key
  refuses Alpha before it reaches the updater or makes a request, even for an old choice or a direct call from the page.
- **Moving between channels.** A stable build holding the alpha key joins Alpha from Settings, and its next update is
  the newest Alpha build. Going back to Stable never installs an older version: the updater installs only newer ones,
  and an Alpha build's version is newer than the newest stable release, so the row says the next Stable release newer
  than this build will install, and the Mac stays on its Alpha build until then. A build made before 111f still moves by
  installing the other channel's build once.
- **When it runs.** A `schedule` trigger runs only from the default branch (`main`). `main` now holds `BRANCH: alpha` in
  `.github/workflows/nightly-desktop.yml`. However, the owner chose "Not now" on 3 Dec 2026 for creating the nightly key
  pair (`docs/decisions/296-desktop-0.1.2.md`), so `NIGHTLY_UPDATER_PUBKEY` and the `nightly` environment's signing
  secrets remain unset: scheduled runs skip cleanly with a workflow warning at "Check the nightly's own updater key"
  before spending build minutes (this scheduled-skip guard takes effect once promoted to `main`), while manual
  `workflow_dispatch` runs and any non-empty malformed or stable key still fail closed. "Run workflow" works from `main`
  only, since the `nightly` environment lets no other branch reach the key, and its `force` box builds an unchanged
  branch once the key exists.
- **Cost.** A changed night is four builds, two of them on macOS. Nothing deletes old `nightly-<date>` releases.
- **Never stable.** A prerelease is never GitHub's `latest`, so `releases/latest/download/latest.json` is untouched.
  Any other release in this repository must still be a prerelease or a draft.

## The secrets

All are GitHub Actions secrets of `mygogocash/manut-ai`, kept in the environment the table names (Settings, Environments),
and one repository variable (Settings, Secrets and variables, Actions, Variables). Never put a value in source, a chat or
a log. The workflows print names only.

| Name | Kept in | What it is | Where it comes from | Status |
| --- | --- | --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | `release` | Manut AI's updater signing key (minisign key id `B63CC33A3F959336`) | Made 3 Dec 2026 on the M5 Max by the lead at the owner's choice, with a random password; the copy for the owner's password manager is in `~/manut-ai-updater-key` on that Mac, deleted once saved | In `release` since 3 Dec; the repository copies are deleted |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | `release` | That key's password | Same folder | In `release` since 3 Dec |
| `APPLE_CERTIFICATE` | `release` | The Developer ID Application certificate with its private key, as a `.p12` file turned into one line of base64 | See "Needs the owner", step 1 | Not added |
| `APPLE_CERTIFICATE_PASSWORD` | `release` | The password chosen when exporting that `.p12` | Same step | Not added |
| `APPLE_ID` | `release` | The email of an Apple ID that belongs to the business's developer team | The person who will notarize | Not added |
| `APPLE_PASSWORD` | `release` | An app-specific password for that Apple ID (not its real password) | See step 3 | Not added |
| `APPLE_TEAM_ID` | `release` | The team's ten-character ID | See step 2 | Not added |
| `NIGHTLY_SIGNING_PRIVATE_KEY` | `nightly` | The nightly's own updater signing key, which only nightly builds trust | Below, step 4 | Not added |
| `NIGHTLY_SIGNING_PRIVATE_KEY_PASSWORD` | `nightly` | That key's password | Same step | Not added |
| `NIGHTLY_UPDATER_PUBKEY` | a repository variable | The nightly key's public half (`nightly.key.pub`), public by nature | Same step | Not added |
| `MANUT_API_ORIGIN` | a repository variable | The API address a release build carries (item 305), production's by the owner's decision of 6 Dec 2026, such as `https://api.example`; unset, a build carries none and opens on Practice as before | Settings, Secrets and variables, Actions, Variables, once production has a public address | Not added |
| `MANUT_NIGHTLY_API_ORIGIN` | a repository variable | The API address a nightly build carries (item 305), the dev API's (`https://dev.manut.xyz`) by the same decision | Same place | Not added |

### The API address a build carries

Every job that builds runs `.github/scripts/api-origin.mjs` first (item 305b), so a wrong address fails the run before
any build minute is spent. Both channels take an unset variable as no address, and refuse anything that is not a bare
`https://` origin (a path, a query, a user name, a loopback host). A release refuses more: the dev API's host (the dev
Worker's route in `apps/api/wrangler.jsonc`, which a test keeps in step), any host with a development, staging or
preview label, any `workers.dev` host, and the nightly's own address. Each release job checks again, because each job
reads the variables when it starts. The failure names the reason as a workflow error; the address is public, never a
secret.

The five `APPLE_` names are the ones Tauri's macOS signing guide uses (https://v2.tauri.app/distribute/sign/macos/). With
any of the five missing the build still runs, unsigned, and the summary names which are missing.

The updater key and Apple's are different things: the updater key lets the app trust an update file; Apple's certificate
lets macOS open the app without a warning.

## Needs the owner

The steps below are Apple's own and could not be checked from here; where Apple's screens differ, Apple's is right.
The Apple Developer account is the business's, an organization, so the Account Holder does step 1.

1. **Certificate.** In developer.apple.com, Certificates, IDs and Profiles, make a Developer ID Application certificate
   (an organization's Account Holder can; others usually cannot). It asks for a certificate signing request: in Keychain
   Access, Certificate Assistant, Request a Certificate from a Certificate Authority, saved to disk. Download the `.cer`,
   double-click it, then in Keychain Access, My Certificates, right-click the certificate (with its key), Export as a
   `.p12` and set a password (that is `APPLE_CERTIFICATE_PASSWORD`). Then in Terminal:
   `openssl base64 -A -in certificate.p12 -out certificate-base64.txt`, and paste the file's contents as
   `APPLE_CERTIFICATE`. Delete both files afterwards.
2. **Team ID.** developer.apple.com, Account, Membership details, Team ID: `APPLE_TEAM_ID`.
3. **Notarization login.** At appleid.apple.com, Sign-In and Security, App-Specific Passwords, make one for the Apple ID
   that is a member of the team (it needs two-factor authentication on): that is `APPLE_PASSWORD`, and the ID's email is
   `APPLE_ID`. The team's agreements on developer.apple.com must be accepted or Apple refuses the submission.
4. Add the five secrets to the `release` environment (never the repository), then run the workflow once on `main` with
   `workflow_dispatch` and read the summary.

An App Store Connect API key (`APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_PATH`) is Tauri's other way to
notarize; this workflow does not use it.

## The two environments and the nightly key (item 141)

The sixth security read (27 Nov 2026) found the signing secrets kept in the repository, where a run of any branch can
read them, and helpers push branches here every day. A secret kept in an environment reaches only the jobs that name it,
and only in the runs the environment lets in. The release's three jobs name `release`; the nightly's build job names
`nightly`. Do these steps before item 141 reaches `main`: a run that names an environment that does not exist creates
it, with no rules and no secrets (GitHub's "Managing environments for deployment"). They work because the repository is
public: on GitHub's Free, Pro and Team plans required reviewers, and on Free environment secrets too, are only
available to public repositories.

1. **`release`.** Settings, Environments, New environment, `release`, Configure environment.
   - Required reviewers: yourself. Leave "Prevent self-review" off: every run here starts under your login, helpers'
     pushes included, so with it on nobody could approve.
   - Deselect "Allow administrators to bypass configured protection rules".
   - Deployment branches and tags: Selected branches and tags. Add deployment branch or tag rule: Ref type Branch, `main`.
     Add another: Ref type Tag, `desktop-v*`.
   - Save protection rules.
2. **`nightly`.** New environment, `nightly`. Deployment branches and tags: Selected branches and tags, one rule, Ref
   type Branch, `main`. That is the branch the nightly's schedule runs from: a `schedule` runs on the default branch,
   and the rule is matched against the run's ref (`GITHUB_REF`), not the `alpha` commit the nightly checks out.
   No reviewer: it runs at 02:17 in Bangkok.
3. **Move the secrets.** Done for the updater key on 3 Dec: the 25 Nov key's copy had stayed on the Mac it was made
   on, so the owner chose a new key (`docs/decisions/198-updater-key.md`); it went straight into `release` and the
   repository copies were deleted. Still to do: the five `APPLE_` secrets, into `release` only, when they exist.
4. **The nightly key pair.** In the repository on your Mac:
   `pnpm --filter @manut/desktop exec tauri signer generate -w "$HOME/manut-ai-nightly-key/nightly.key"`, and choose a
   password when it asks. It writes the private key to `nightly.key` and the public key to `nightly.key.pub`.
   - In `nightly`, Environment secrets: `NIGHTLY_SIGNING_PRIVATE_KEY` is the whole of `nightly.key`, and
     `NIGHTLY_SIGNING_PRIVATE_KEY_PASSWORD` that password.
   - Settings, Secrets and variables, Actions, Variables, New repository variable: `NIGHTLY_UPDATER_PUBKEY` is the whole
     of `nightly.key.pub`. Since item 111f the release workflow reads it too, so stable releases offer the Alpha channel.
   - Keep `nightly.key` and its password in your password manager, then delete the folder.
5. **Check.** The next nightly, from `main`, passes "Check the nightly's own updater key" and its feed job's key check;
   the release skill's `verify-release.mjs` checks its files against the nightly key. The next release asks you to
   approve each of its jobs.

## Checking a build is signed and notarized

The run checks the app itself when the secrets are present (`codesign --verify`, the Developer ID authority, the stapled
ticket, Gatekeeper's assessment) and fails if any does not hold. By hand, on the downloaded `.dmg`, after dragging the
app out of it:

```sh
codesign --verify --deep --strict --verbose=2 "/Applications/Manut AI.app"
codesign -dv --verbose=2 "/Applications/Manut AI.app" 2>&1 | grep Authority
xcrun stapler validate "/Applications/Manut AI.app"
spctl --assess --type execute --verbose=2 "/Applications/Manut AI.app"
```

Authority should name "Developer ID Application" and the business's team, and `spctl` should say "accepted" with
"source=Notarized Developer ID". On a Mac that has not seen the file before, the `.dmg` opening with no warning is the
real test.

## How the updater decides

- `apps/desktop/src-tauri/tauri.conf.json` pins the public key (id `B63CC33A3F959336`, since 3 Dec; the 25 Nov key `C74B6B3F298928A7` is retired) and one endpoint:
  `https://github.com/mygogocash/manut-ai/releases/latest/download/latest.json`.
- GitHub serves that address from the newest release that is published and not a prerelease. A draft is skipped, so the
  run's `latest.json` does nothing until the owner publishes. That needs the repository to be public, which it is.
- `latest.json` carries the version and, per chip, the update bundle's address and signature. The app compares the
  version with its own (semver), downloads the bundle for its chip and installs it only if the signature verifies against
  the pinned key. A bundle signed with any other key is refused.
- Since `tauri-apps/tauri-action` 1.0 (pinned from 26 Nov 2026, item 127), that address is the GitHub API's address of
  the asset, `https://api.github.com/repos/mygogocash/manut-ai/releases/assets/<id>`, not a `releases/download/` one
  (its `upload-version-json.ts` at action-v1.0.0). The updater asks for it with `Accept: application/octet-stream`
  (`tauri-plugin-updater` 2.14.1, `updater.rs`), which GitHub answers with the file; an asset keeps its id when its
  draft is published. Such a request carries no token, and GitHub allows 60 of them an hour from one IP address, so a
  shop with many Macs behind one connection updates them over more than an hour. 1.0 also puts the version into the
  update bundles' names (`Manut.AI_<version>_aarch64.app.tar.gz`).
- The app asks when it opens, every 6 hours, and when its window comes back after half an hour (`src/sidebar/updater.ts`).
- Any other release in this repository must be marked a prerelease, or it becomes `latest` and the updater finds no
  `latest.json` (the check fails quietly and retries). The nightly releases are prereleases for this reason.
- Each check names its channel's feed and verifies with that channel's key only (item 111f, above). A build made
  without `NIGHTLY_UPDATER_PUBKEY` offers and checks Stable only, ignoring a previously saved Alpha choice, and its shell
  refuses a direct request to check Alpha (as item 141c did).
- The key cannot be changed after a release ships: installed apps trust only this key (`docs/decisions.md`, 25 Nov).

A local `pnpm tauri build` now makes the updater's files too and so needs `TAURI_SIGNING_PRIVATE_KEY`; for a local build
without it add `--config '{"bundle":{"createUpdaterArtifacts":false}}'`.

## Signing apart from the build (item 141b, proposed)

Item 141 keeps the keys from every branch but `main` and the `desktop-v` tags, but the build itself still runs with them
in its environment: the app's `beforeBuildCommand` (`pnpm build`), `build.rs`, every npm and cargo package those load,
and `tauri-action`. A dependency release that steals them needs to be built once. The fix is to build with no secret at
all and sign afterwards, in a job that runs nothing from the repository or its dependencies. It waits for the owner's
first signed release (later than unsigned pre-release 0.1.2), so the signed path as it is has run once to compare with.

What the pinned tools offer, read in their source and `--help` and not run:

- Tauri CLI 2.12.6, `tauri build --no-sign`: "Skip code signing when bundling the app". Its `bundle.rs` skips the updater
  signatures with the same flag ("Updater signing is skipped due to --no-sign flag") and still makes the update files
  (the Mac `.app.tar.gz`, the AppImage, the `-setup.exe`), unsigned.
- `tauri signer sign <file>`, with the key and password in `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and `--app-version <version>`, which puts the version into the signature's
  trusted comment as `tauri build` does.
- `tauri-action` at `action-v1.0.0` makes or fills a release only when `tagName` or `releaseId` is set, and uploads the
  bundles as workflow artifacts with `uploadWorkflowArtifacts`. It has no step that signs a build it did not make.

The steps, per workflow (the nightly's are the same with its own environment, key and feed):

1. **Build**, the four platforms as today, with no `environment:`, no secret and `contents: read`: `tauri-action` with
   `--no-sign` in `args`, no release inputs and `uploadWorkflowArtifacts: true`. Wanted from it: the Mac `.app` (its
   unsigned `.dmg` and `.app.tar.gz` are made again later), the AppImage and `.deb`, and the `-setup.exe`.
2. **Sign**, one macOS job with `environment: release`, so a release asks for one approval instead of four. It checks
   out only `Entitlements.plist` from the same commit (a sparse checkout, read as data), downloads the artifacts, and
   uses only Apple's tools on the runner image (`security`, `codesign`, `ditto`, `xcrun notarytool`, `xcrun stapler`,
   `hdiutil`) and the Tauri CLI installed alone at 2.12.6 with `npm install --ignore-scripts` into an empty folder,
   checked against the integrity `pnpm-lock.yaml` records, for `signer sign`. For each chip: the certificate into a
   throwaway keychain (as today); `codesign --force --options runtime --timestamp --entitlements` with the Developer ID
   identity; `ditto -c -k --keepParent`, `notarytool submit --wait`, `stapler staple`; the checks the release runs today
   (`codesign --verify`, the authority, `stapler validate`, `spctl --assess`); then the update bundle (`tar -czf` of the
   stapled app) and its `.sig` with `signer sign --app-version`, and the `.dmg` from the stapled app with
   `hdiutil create -format UDZO`. Then the `.sig` of the AppImage and of the `-setup.exe`: a signature is the same made
   on any machine.
3. **Publish**, on Linux with `contents: write` and no signing secret, so it may run the repository's own reviewed code:
   the draft `desktop-v<version>` made with `gh release create --draft`, every file and `.sig` uploaded under the names
   tauri-action 1.0 gives them, and `latest.json` written from them by a script beside `nightly.mjs`, in tauri-action
   1.0's shape (the version, and per platform the signature and the asset's address).

What changes in the outputs:

- The `.dmg` is made by `hdiutil`, not Tauri's bundler, so it loses the arranged window (background and icon places)
  unless the job copies that layout. The app inside is the same signed and stapled one.
- The update files, their names, the signatures (the same key, the version in the trusted comment) and `latest.json`
  stay as today, so `verify-release.mjs` checks them unchanged. Linux and Windows files are exactly what `--no-sign`
  builds (they were never code-signed); only where their `.sig` is made moves.
- One approval per release, and no job that runs the app's build holds a key or a token that can write a release.
- What it does not change: the sign job signs whatever the build made, so a dependency that alters the app is still
  signed. What it removes is the theft of a key, which would let anyone sign anything, for good.

How its first run is checked: on a `desktop-v` tag after the first signed release, the sign job's own checks pass; the build jobs' logs say
"Updater signing is skipped due to --no-sign flag" and their steps name no secret; `verify-release.mjs` passes on the
draft with its asset list; the `.dmg` opens with no warning on a Mac that has not seen it; and an installed build on key
`B63CC33A3F959336` takes the update. For the nightly: the first night's feed job passes its key check, and an Alpha Mac
takes the update.

## Verified vs not verified yet

**Verified on `desktop-v0.1.2` (unsigned pre-release, 3 Dec 2026):**

- The `release` GitHub Environment held the new updater key (`B63CC33A3F959336`), waited for owner approval, and built
  all four platform jobs (Mac Apple silicon, Mac Intel, Linux AppImage and `.deb`, Windows NSIS) under `tauri-action`
  1.0 (`1deb371`) into one draft with 13 assets and a combined `latest.json`.
- `verify-release.mjs` verified every update signature against key `B63CC33A3F959336`, both `.dmg` images opened cleanly,
  and the Apple silicon app launched once locally (downloaded via `gh`, without browser quarantine).

**Not verified yet (explicit evidence gaps):**

- **Signed and notarized Mac builds:** none of the five `APPLE_*` secrets has been added to `release` (plan item `181` /
  issue `#109`), so the signed path (`codesign --verify`, Developer ID authority, `xcrun stapler validate`, `spctl
  --assess`) has never run. It is checked only statically by `actionlint`, `.github/scripts/release-desktop.test.mjs`,
  and Tauri's documentation.
- **Browser-quarantined first open on macOS:** opening a browser-downloaded `.dmg` through Gatekeeper has not been
  recorded on a clean Mac.
- **Real Intel Mac, Windows and Linux installs:** the `0.1.2` Intel Mac app, Windows NSIS installer, and Linux AppImage
  and `.deb` were not launched on physical Intel Mac, Windows or Linux hardware.
- **Nightly channel end to end:** `NIGHTLY_SIGNING_PRIVATE_KEY`, `NIGHTLY_SIGNING_PRIVATE_KEY_PASSWORD` and
  `NIGHTLY_UPDATER_PUBKEY` are not configured yet (`docs/decisions/296-desktop-0.1.2.md`), so no nightly prerelease or
  `nightly.json` feed has been published and no in-app switch to Alpha has been exercised against a live feed.
- **Built-in API origin (`MANUT_API_ORIGIN`, `MANUT_NIGHTLY_API_ORIGIN`):** both repository variables stay unset until
  production has a public API address and the owner turns them on; `.github/scripts/api-origin.test.mjs` verifies the
  guard offline.
- **In-app self-update across two full releases:** no full (non-prerelease) version has been published yet, so
  `releases/latest/download/latest.json` is not active.
