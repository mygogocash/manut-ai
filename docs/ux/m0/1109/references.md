# References: open-source libraries, as references only

Part of [the component reuse matrix](README.md) (item uxu01, GitHub #1109). **No dependency is proposed here, and none is added.**
The rule this page serves is the kit's own: [`packages/ui-kit/README.md`](https://github.com/mygogocash/manut-ai/blob/7b3b0ee71f3c14c26f3da0b813add099923a7df3/packages/ui-kit/README.md)
says the tokens and controls are "in one copy that every app draws from" with "No UI library", and
[`docs/design/redesign/README.md`](https://github.com/mygogocash/manut-ai/blob/7b3b0ee71f3c14c26f3da0b813add099923a7df3/docs/design/redesign/README.md)
says "No new UI library, no second copy of a control." Introducing a production UI library is a separate decision (#1106, scope
and guardrails). Each library below is set against a gap the matrix verified; where the matrix found no verified gap, the entry says so.

Inspected revision: `7b3b0ee71f3c14c26f3da0b813add099923a7df3`. The facts about each library were read on **2026-12-14** from its package
registry entry, its project repository or its licence file, not from memory, and each entry lists its sources. Two kinds of number have another
source: the versions the prototype used (from its own notices, below) and the sizes (measured here, `[A]`). Labels as in the README: no label
means read from a source on that date, `[A]` an automated check run for this item (command below), `[N]` not measured.

## Summary

| Library | Gap in the matrix | Gap verified? | Cost measured here | Reading |
| --- | --- | --- | --- | --- |
| assistant-ui | R20 to R24 (composer, messages, streaming) | No: the desktop composer and messages already cover IME guard, stop, queue, drafts, limits, answer actions and retry. The phone's IME and cancellation are not measured [N] | 116.8 KiB gzip for the provider, runtime and three primitives [A] | Reference only. Keep the conversation store and the existing composer |
| Streamdown | R24, R25 (unfinished Markdown while streaming) | No: streaming cost and the look of an unfinished fence or table were not measured [N] | 182.5 KiB gzip [A]; fails the product's lookbehind scan [A] | Not usable in the desktop build without a decision to relax the scan |
| Base UI | R10 (menu features), R17 (dialog focus), R18 (tooltip) | Yes for the three: the kit has no submenu, checkable items, dialog or tooltip, and two hand-built focus traps exist | Menu 60.1, Dialog 23.3 and Switch with Progress 7.1 KiB gzip [A]; the kit's Menu is 2.1 and its Switch 0.5 [A] | Reference for interaction patterns. Extend the kit instead |
| React Aria Components | R29 (search clear), R10, R19 | Yes for R29: the kit's Field has no clear button | SearchField 18.7 and Menu with Popover 48.7 KiB gzip [A]; the kit's Field is 1.0 [A] | Reference for the search field's keys. Extend the kit's Field |
| Recharts | R33 (charts) | No: no chart surface exists to test against [N] | 122.4 KiB gzip for one bar chart [A] | Deferred, as the plan already says. Text totals and HTML bars stay |
| react-markdown and remark-gfm | R26 (no Markdown on the phone and web), R25 (element allow-list) | Yes for R26 | 49.4 KiB gzip [A]; already installed for the desktop | Not a new package for the desktop. Lift the existing renderer; see the uncertainty below |
| Lucide | R41 (six meanings missing from the icon sets) | Partly: six meanings only | Six icons 2.3 KiB gzip through lucide-react [A] | Not needed. Draw the six in the existing sets |

## How the facts were gathered

* **Package registry** (`https://registry.npmjs.org/<name>`, read 2026-12-14T16:32:08Z): versions, publish times, licence field, runtime
  dependencies, peer dependencies, unpacked size, file count, release dates, repository field. A release counts as stable when its
  version has no hyphen.
* **Project repository** (`https://api.github.com/repos/<owner>/<repo>` and its `/license`, `/releases/latest` and
  `/commits?since=2026-09-15T00:00:00Z[&path=<package folder>]`, read 2026-12-14, finished at 16:42:01Z): archived flag, last push,
  the licence file's path and text, the latest release object and the commits in the 90 days before the read. For a monorepo the commit count is
  limited to the package's folder.
* **Advisories** (`https://api.github.com/advisories?ecosystem=npm&affects=<package>[@<version>]`, the GitHub Advisory Database, read 2026-12-14
  in the same run): the count of advisories that affect the package, and the count that affect the version named. The same query for a package
  that does have advisories returned 11 (checked with `lodash`), so a zero is a real answer to that query. It covers the package itself, not its
  dependencies, and it supports "no advisory is listed", not "safe".
* **The version the prototype used** comes from the prototype's software notices, which sit in a private study folder this repository does not hold.
  The prototype is scripted: its timings and simulated actions are not evidence about the app, and only these versions are taken from it.
* **The version this repository has** comes from `pnpm-lock.yaml` at the revision above.

## Table 1a: versions and licences

| Package | Version the prototype used | Version in this repository | Latest, published (registry) | Licence (registry; licence file) |
| --- | --- | --- | --- | --- |
| `@assistant-ui/react` | 0.15.40 | not installed | 0.15.40, 2026-12-10T13:04:15Z | MIT; `LICENSE` is the MIT text |
| `streamdown` | not used | not installed | 2.8.3, 2026-12-14T10:36:50Z | Apache-2.0; `LICENSE` is the Apache 2.0 text with a copyright line (GitHub's detector reports NOASSERTION) |
| `@base-ui/react` | 1.9.0 | not installed | 1.9.0, 2026-10-09T08:52:43Z | MIT; `LICENSE` is the MIT text |
| `react-aria-components` | 1.23.0 | not installed | 1.23.0, 2026-12-02T17:17:04Z | Apache-2.0; `LICENSE` is the Apache 2.0 text |
| `recharts` | 3.11.3 | not installed | 3.11.3, 2026-11-29T12:53:10Z | MIT; `LICENSE` is the MIT text |
| `react-markdown` | 10.1.0 | 10.1.0 (importer `apps/desktop` only) | 10.1.0, 2025-03-07T10:32:53Z | MIT; `license` is the MIT text |
| `remark-gfm` | 4.0.1 | 4.0.1 (importer `apps/desktop` only) | 4.0.1, 2025-02-10T12:43:10Z | MIT; `license` is the MIT text |
| `lucide-static` | 0.468.0, published 2024-12-05T12:22:58Z | not installed | 1.91.0, 2026-12-12T06:13:03Z | ISC; `LICENSE` is the ISC text plus an MIT notice for the icons derived from the Feather project (the file lists their names) |
| `lucide-react` | not used | not installed | 1.91.0, 2026-12-12T06:14:49Z | ISC, as `lucide-static` |

The prototype's versions equal the latest for six packages and are two years behind for Lucide (0.468.0 against 1.91.0), so a check of which Lucide
names still exist in 1.91.0 is not covered by these numbers [N]. The six names the bundle script imports from `lucide-react` 1.91.0 do exist, since the
script built [A].

## Table 1b: size, dependencies and maintenance

| Package | Runtime dependencies (latest) | Peer dependencies (latest) | Unpacked size, files | Stable releases in the 365 days before 2026-12-14 | Repository: last push; commits since 2026-09-15 | Advisories listed |
| --- | --- | --- | --- | --- | --- | --- |
| `@assistant-ui/react` | 10: `@assistant-ui/core`, `@assistant-ui/store`, `@assistant-ui/tap`, `assistant-cloud`, `assistant-stream`, `radix-ui`, `react-textarea-autosize`, `safe-content-frame`, `zod`, `zustand` | `react`, `react-dom` (18 or 19); the type packages are optional | 2,994,595 bytes, 1,154 files | 99 (469 versions since 2024-05-07; the series is 0.x) | 2026-12-14T09:33:28Z; 159 on `assistant-ui/packages/react` | 0 for the package and for 0.15.40 |
| `streamdown` | 16, among them `marked`, `rehype-harden`, `rehype-raw`, `rehype-sanitize`, `remark-gfm`, `remark-parse`, `remark-rehype`, `remend`, `tailwind-merge`, `unified` | `react`, `react-dom` (18 or 19) | 151,299 bytes, 15 files | 15 (65 versions since 2025-08-14) | 2026-12-14T14:18:24Z; 68 on `streamdown/packages/streamdown` | 0 for the package and for 2.8.3 |
| `@base-ui/react` | 5: `@babel/runtime`, `@base-ui/utils`, `@floating-ui/react-dom`, `@floating-ui/utils`, `use-sync-external-store` | `react`, `react-dom` (17 to 19); `date-fns` and `@date-fns/tz` are optional | 10,377,319 bytes, 3,451 files | 10 (13 versions since 2025-12-11) | 2026-12-14T11:33:16Z; 234 on `base-ui/packages/react` | 0 for the package and for 1.9.0 |
| `react-aria-components` | 8: `@internationalized/date`, `@internationalized/string`, `@react-types/shared`, `@swc/helpers`, `client-only`, `react-aria`, `react-stately`, `use-sync-external-store` | `react`, `react-dom` (16.8 to 19) | 7,415,629 bytes, 1,476 files; `sideEffects` is `["*.css"]` | 13 (933 versions since 2018-06-12) | 2026-12-14T16:38:48Z; 69 on `react-spectrum/packages/react-aria-components` | 0 for the package and for 1.23.0 |
| `recharts` | 10, among them `@reduxjs/toolkit`, `react-redux`, `immer`, `reselect`, `victory-vendor`, `es-toolkit` | `react`, `react-dom`, `react-is` | 8,951,517 bytes, 923 files; Node 18 or later | 13 (304 versions since 2015-08-07) | 2026-12-14T13:51:05Z; 510 on the whole repository | 0 for the package and for 3.11.3 |
| `react-markdown` | 11, among them `hast-util-to-jsx-runtime`, `mdast-util-to-hast`, `remark-parse`, `remark-rehype`, `unified` | `react` 18 or later | 52,637 bytes, 9 files | 0 (the latest release is 2025-03-07) | 2026-10-03T15:08:56Z; 2 on the whole repository | 0 for the package and for 10.1.0 |
| `remark-gfm` | 6, among them `mdast-util-gfm`, `micromark-extension-gfm`, `remark-parse`, `unified` | none | 21,993 bytes, 8 files | 0 (the latest release is 2025-02-10) | 2025-02-10T12:43:08Z; 0 on the whole repository | 0 for the package and for 4.0.1 |
| `lucide-static` | 0 | none | 60,124,021 bytes, 6,906 files for 1.91.0 (0.468.0: 30,957,951 bytes) | 109 (671 versions since 2021-10-01) | 2026-12-14T16:41:19Z; 429 on the whole repository | 0 for the package, for 0.468.0 and for 1.91.0 |
| `lucide-react` | 0 | `react` 16.5.1 to 19 | 37,140,421 bytes, 5,066 files | 109 (743 versions since 2020-10-19) | as `lucide-static` | not queried separately [N] |

No repository in the table was archived or disabled on 2026-12-14. GitHub's "latest release" object for `assistant-ui` names a different package of that
monorepo (`@assistant-ui/eve@0.0.30`, 2026-12-12), so the package's own releases come from the registry, as the table does.

## Bundle measurement [A]

`docs/ux/m0/1109/tools/measure-bundles.mjs` installs the exact versions above into a scratch folder outside the repository, bundles one small entry
for each candidate with esbuild 0.28.2 (React left out, minified, `es2022`), measures raw bytes and gzip level 9, and searches each result for the two
tokens the product's own scan looks for (`(?<=` and `(?<!`, `apps/desktop/src/code/bundleCompatibility.ts`; the rule is
[decision 165](https://github.com/mygogocash/manut-ai/blob/7b3b0ee71f3c14c26f3da0b813add099923a7df3/docs/decisions/165-file-editor.md), rows 7 and 14:
macOS 11's web view cannot parse lookbehind). The kit's own controls are bundled the same way from this checkout for comparison.

Command: `node docs/ux/m0/1109/tools/measure-bundles.mjs --work <scratch folder outside the repository>` at `7b3b0ee71f3c14c26f3da0b813add099923a7df3`,
first run 2026-12-14 and run again 2026-12-15 with the script as committed, which gave the same numbers. Result: every entry built, 14 of 14 (PASS).

| Entry | What it bundles | Raw KiB | Gzip KiB | Lookbehind tokens |
| --- | --- | --- | --- | --- |
| kit-switch | the kit's Switch (baseline) | 1.1 | 0.5 | none |
| kit-menu | the kit's Menu (baseline) | 4.4 | 2.1 | none |
| kit-field | the kit's Field (baseline) | 2.0 | 1.0 | none |
| kit-all | every export of the kit's index (upper bound) | 19.8 | 7.4 | none |
| assistant-ui | provider, external-store runtime, thread, composer and message primitives | 389.0 | 116.8 | none |
| streamdown | its one component | 609.3 | 182.5 | **found: both** |
| base-ui-switch-progress | Switch and Progress | 17.7 | 7.1 | none |
| base-ui-menu | Menu | 176.8 | 60.1 | none |
| base-ui-dialog | Dialog | 67.9 | 23.3 | none |
| aria-search | SearchField with Input, Button and Label | 54.2 | 18.7 | none |
| aria-menu | Menu with its trigger, item and popover | 151.3 | 48.7 | none |
| recharts-bar | a bar chart with axes, a tooltip and a responsive container | 421.8 | 122.4 | none |
| markdown-gfm | react-markdown with remark-gfm (what the desktop already ships) | 162.8 | 49.4 | found: `(?<!` |
| lucide-six | six icons from `lucide-react` | 4.9 | 2.3 | none |

Where the tokens come from [A]: the same command prints, under each row that was found, the installed package whose source holds the token, among the
inputs esbuild's metafile says contributed bytes. In the run above: `markdown-gfm` has `(?<!` only in `mdast-util-gfm-autolink-literal@2.1.2`,
a package the repository patches (`pnpm-workspace.yaml`, `patches/mdast-util-gfm-autolink-literal@2.1.2.patch`) and the scratch folder did not.
`streamdown` has `(?<=` in `streamdown@2.8.3` (a regular-expression literal in its own chunk) and in `marked@18.4.1`, and `(?<!` in the same unpatched
autolink package and in `marked@18.4.1`. What `marked` does with them was read in its installed file: it builds `"(?<=1)(?<!1)"` into a
`new RegExp` inside a `try`, to find out whether the engine accepts lookbehind. That cannot break parsing, but the product's scan searches text and
would still flag it. If the autolink package resolved to the version the repository patches (2.1.2, as in the scratch install) its patch would
already remove one source, so two would remain; that combination was not built [N]. Decision 165 (rows 7 and 14) says to keep the whole-bundle scan
strict, so Streamdown would need a new decision that relaxes the scan or a patch for those two sources.

What these numbers are and are not. They are estimates of the order of size from one bundler that is not the app's (the app builds with Vite and
Rolldown), with React left out and without the app's code splitting. They are not the start-up cost, which was not measured on a desktop or a phone [N].
The repository's own method for recording the size of a build is `docs/perf-baseline.md` with `docs/perf-baseline/sizes.mjs`, and any real proposal
would measure the real build that way. Nothing was installed in the repository. The scratch folder holds the pinned candidate packages from the public registry (installed with scripts off), the
script's own entry files and esbuild's output, and no copy of the repository's files.

## Each library against its gap

### assistant-ui (`@assistant-ui/react`)

* **Gap in the matrix.** R20 and R21 (composers), R22 and R23 (messages), R24 (streaming). No gap on the desktop that this would fill: the desktop
  composer has an IME guard that names Chinese, Japanese and Korean, a stop button, queued and steered follow-ups, drafts and counted limits, each with tests
  listed in R20. On the phone the composer is 149 lines with no kit control; how it behaves under a Thai input method is not measured [N].
* **Would duplicate.** The two composers, `Bubble` and `Timeline` and the conversation store's own runtime. Any use would be through an
  external-store adapter over the existing store, so it adds a layer rather than removing one.
* **Maintenance.** Pre-1.0 (0.15.40) with 99 stable releases in a year; the repository was pushed on 2026-12-14. An API that moves that often is
  a cost at each upgrade the repository would take on.
* **Tauri and phone.** Peers accept React 19, as the repository has (19.3.1). The primitives bundle has no lookbehind [A]. Neither engine was run [N].
* **Bundle.** 116.8 KiB gzip against 7.4 KiB for the kit's whole index [A, estimate].
* **Effort against extending the kit.** The matrix names no composer or message extension to compare. Replacing the desktop composer means re-proving the IME guard,
  queue, stop, drafts and limits that R20's tests prove today, so it is not an extension but a rewrite (an estimate from the size of the code, not a measurement).
* **Fallback.** Keep the existing composer and timeline; nothing changes.
* **Uncertain.** Thai IME, cancellation, queued turns, branch and draft identity and streaming cost under this library: none measured [N].
* **Sources.** `https://registry.npmjs.org/@assistant-ui%2Freact`; `https://api.github.com/repos/assistant-ui/assistant-ui` and its `/license`,
  `/releases/latest` and `/commits?since=2026-09-15T00:00:00Z&path=packages/react`; `https://github.com/assistant-ui/assistant-ui/blob/main/LICENSE`;
  `https://api.github.com/advisories?ecosystem=npm&affects=%40assistant-ui%2Freact%400.15.40`. All read 2026-12-14.

### Streamdown (`streamdown`)

* **Gap in the matrix.** R24 and R25: the desktop draws a streaming answer by passing the partial text to the same Markdown renderer. Whether an unfinished
  code fence or table looks wrong while it streams, and what each update costs, were not measured [N], so no gap is verified.
* **Would duplicate.** `MarkdownRender`, which already uses `react-markdown` and `remark-gfm` (both lazy-loaded). Streamdown depends on `remark-gfm`, `remark-parse`,
  `remark-rehype` and `unified` as well, and adds `marked`, `rehype-raw`, `rehype-sanitize`, `rehype-harden`, `remend` and `tailwind-merge`.
* **Maintenance.** First published 2025-08-14, 65 versions, 15 stable releases in a year; pushed on 2026-12-14. The licence file is the Apache 2.0 text; the
  notice duties of Apache-2.0 were not evaluated [N].
* **Tauri and phone.** The lookbehind scan fails (sources above) [A]. Decision 165, rows 7 and 14, keeps that scan strict, so the desktop build could
  not take Streamdown without a new decision or patches. The phone's target engine was not checked [N].
* **Bundle.** 182.5 KiB gzip for its one component, against 49.4 KiB for the pair the desktop already ships [A, estimate].
* **Effort against extending the kit.** Not compared, since no gap is verified. The idea worth keeping is completing unterminated syntax while streaming, and that is
  a separate small package (`remend` 1.5.2 in the scratch install), which was not evaluated [N].
* **Fallback.** Keep `MarkdownRender`.
* **Uncertain.** How its markup is styled without Tailwind (it depends on `tailwind-merge`) was not read [N].
* **Sources.** `https://registry.npmjs.org/streamdown`; `https://api.github.com/repos/vercel/streamdown` and its `/license`, `/releases/latest` and
  `/commits?since=2026-09-15T00:00:00Z&path=packages/streamdown`; `https://github.com/vercel/streamdown/blob/main/LICENSE`;
  `https://api.github.com/advisories?ecosystem=npm&affects=streamdown%402.8.3`. All read 2026-12-14.

### Base UI (`@base-ui/react`)

* **Gap in the matrix.** R10: the kit's Menu has no submenu, no checkable or radio items, no opening at a pointer and one separator, while 16 product files
  draw `role="menu"` by hand. R17: no kit Dialog or Sheet, two hand-built focus traps and 55 files that declare a dialog role. R18: no tooltip. These are verified from source.
  The Switch (R04) and Progress (R31) are not gaps: the kit's Switch exists and the desktop's Progress is 31 lines.
* **Would duplicate.** The kit's Switch, Menu and Popover, the desktop's Progress and both focus traps. Using it beside the kit would be a second control system, which
  the kit's README rules out; using it instead of the kit's Menu would mean restyling it with the kit's CSS and re-proving `Menu.test.tsx`.
* **Maintenance.** The `@base-ui/react` name was first published on 2025-12-11 and has 13 versions; the latest, 1.9.0 (2026-10-09), is the one the prototype used.
  The repository was pushed on 2026-12-14 with 234 commits on `base-ui/packages/react` in 90 days and 524 open issues and pull requests.
* **Tauri and phone.** No lookbehind in the Switch with Progress, Menu or Dialog bundles [A]. Peers accept React 19; `date-fns` and `@date-fns/tz` are optional peers
  and only matter for date components, which no row needs. Neither engine was run [N].
* **Bundle.** Menu 60.1 KiB gzip and Dialog 23.3 KiB, against 2.1 KiB for the kit's Menu [A, estimate].
* **Effort against extending the kit.** The kit's Menu is 168 lines with 138 lines of tests, and R10 names four additions (submenu or step view, checkable and radio items,
  pointer-anchored opening, extra separators). That is an estimate from file sizes, not a measurement; the first step it needs is reading the 16 hand-built menus, which was not done [N].
* **Fallback.** Extend the kit's Menu and Popover; lift the two focus traps into one kit module (R17).
* **Uncertain.** Its behaviour with Thai type-ahead and IME, and its keyboard and screen-reader behaviour in the desktop's web view: not run [N].
* **Sources.** `https://registry.npmjs.org/@base-ui%2Freact`; `https://api.github.com/repos/mui/base-ui` and its `/license`, `/releases/latest` and
  `/commits?since=2026-09-15T00:00:00Z&path=packages/react`; `https://github.com/mui/base-ui/blob/master/LICENSE`;
  `https://api.github.com/advisories?ecosystem=npm&affects=%40base-ui%2Freact%401.9.0`. All read 2026-12-14.

### React Aria Components (`react-aria-components`)

* **Gap in the matrix.** R29: the kit's Field has a search type and no clear button, and 11 product files draw their own `<input type="search">`, none through the Field.
  R10 and R19 (menu and listbox) are the same kind of gap as for Base UI.
* **Would duplicate.** The kit's Field and Menu and Palette's combobox and listbox.
* **Maintenance.** The package dates from 2018-06-12 with 933 versions, 13 stable releases in a year, latest 1.23.0 (2026-12-02), the version the prototype used. The repository was pushed on
  2026-12-14 with 69 commits on the package's folder in 90 days and 744 open issues and pull requests.
* **Tauri and phone.** No lookbehind in the SearchField or Menu bundles [A]. Peers accept React 19. `sideEffects` is `["*.css"]`, so its CSS imports are kept. Neither engine was run [N].
* **Bundle.** SearchField 18.7 KiB gzip and Menu with its popover 48.7 KiB, against 1.0 KiB for the kit's Field [A, estimate].
* **Effort against extending the kit.** A clear button is a small addition to a 110-line Field (R29 lists what it must do: a name, a 44px press area, Escape clears, focus stays, safe during an IME
  composition). That is an estimate from file sizes, not a measurement.
* **Fallback.** Extend the kit's Field.
* **Uncertain.** How its SearchField behaves with a Thai input method, and what its translated strings contain, were not read [N].
* **Sources.** `https://registry.npmjs.org/react-aria-components`; `https://api.github.com/repos/adobe/react-spectrum` and its `/license`, `/releases/latest` and
  `/commits?since=2026-09-15T00:00:00Z&path=packages/react-aria-components`; `https://github.com/adobe/react-spectrum/blob/main/LICENSE`;
  `https://api.github.com/advisories?ecosystem=npm&affects=react-aria-components%401.23.0`. All read 2026-12-14.

### Recharts (`recharts`)

* **Gap in the matrix.** R33: no chart package in the 30 `package.json` files and no chart component by file name [A], and no reporting surface was found to test one against [N]. Usage and spend are plain HTML bars, and receipts are a real table (R32).
* **Would duplicate.** No existing chart (R33). It would duplicate the text totals unless it draws them from the same numbers.
* **Maintenance.** 304 versions since 2015, 13 stable releases in a year, latest 3.11.3 (2026-11-29), the version the prototype used. The repository was pushed on 2026-12-14 with 510 commits in 90 days and 512 open issues
  and pull requests.
* **Tauri and phone.** No lookbehind in the bar chart bundle [A]. It brings state libraries (`@reduxjs/toolkit`, `react-redux`, `immer`, `reselect`) among its 10 runtime dependencies. Neither engine was run [N].
* **Bundle.** 122.4 KiB gzip for one bar chart with a tooltip [A, estimate]; a lazily loaded chunk would keep it off the start-up path, which was not measured [N].
* **Effort against extending the kit.** There is nothing to extend: `formatMoney` is English only (R32), so a chart's tooltip and axis would need a decided Thai money format first.
* **Fallback.** Text totals and HTML bars, which exist.
* **Uncertain.** Keyboard and screen-reader access to chart data, localized currency in a chart and the load on a phone: none measured [N].
* **Sources.** `https://registry.npmjs.org/recharts`; `https://api.github.com/repos/recharts/recharts` and its `/license`, `/releases/latest` and `/commits?since=2026-09-15T00:00:00Z`;
  `https://github.com/recharts/recharts/blob/main/LICENSE`; `https://api.github.com/advisories?ecosystem=npm&affects=recharts%403.11.3`. All read 2026-12-14.

### react-markdown and remark-gfm

* **Gap in the matrix.** R26: mobile-ui, web and phone have no Markdown renderer and no Markdown dependency (importer census: both packages are installed only for `apps/desktop` [A]), so answers
  are plain text there. R25: the desktop renderer has no element allow-list.
* **Would duplicate.** Nothing new: they are the desktop's own renderer (`react-markdown` 10.1.0 and `remark-gfm` 4.0.1 in `pnpm-lock.yaml`, loaded lazily behind `Markdown`). Lifting the renderer's pure parts,
  or loading the same pair lazily in mobile-ui, adds no new package.
* **Maintenance.** The latest releases are 2025-03-07 and 2025-02-10, with no release in the year before 2026-12-14. `react-markdown` was pushed on 2026-10-03 (2 commits in 90 days, 6 open issues and
  pull requests); `remark-gfm` was last pushed on 2025-02-10 (0 commits in 90 days, 2 open). That reads as stable and quiet, not abandoned, but it is also why the repository already carries a patch for one of
  their dependencies.
* **Tauri and phone.** The scan finds `(?<!` in the pair only through the unpatched `mdast-util-gfm-autolink-literal@2.1.2`, which the repository patches (decision 165, row 14). Whether the patch also applies to
  a new importer in mobile-ui was not run [N]. The phone app builds for Safari 17 (`apps/phone/vite.config.ts`, `build.target`); whether that engine parses lookbehind was not checked [N].
* **Bundle.** 49.4 KiB gzip in the scratch build [A, estimate]; the desktop's own note for its lazy Markdown chunk says about 80 KiB, which includes more than this pair.
* **Effort against extending the kit.** Moving code that already has tests (`markdownCompatibility.test.tsx`, `markdownLazy.test.tsx`, `LinkChip.security.test.tsx`) is smaller than writing a renderer. An estimate, not a measurement.
* **Fallback.** The renderer already falls back to a plain view that keeps line breaks, with Try again.
* **Uncertain.** The image policy (whether a remote image loads inside a message) and the look of unfinished syntax while streaming were not run [N].
* **Sources.** `https://registry.npmjs.org/react-markdown` and `https://registry.npmjs.org/remark-gfm`; `https://api.github.com/repos/remarkjs/react-markdown` and `https://api.github.com/repos/remarkjs/remark-gfm`, each with
  `/license`, `/releases/latest` and `/commits?since=2026-09-15T00:00:00Z`; `https://github.com/remarkjs/react-markdown/blob/main/license` and `https://github.com/remarkjs/remark-gfm/blob/main/license`;
  `https://api.github.com/advisories?ecosystem=npm&affects=react-markdown%4010.1.0` and `...affects=remark-gfm%404.0.1`. All read 2026-12-14.

### Lucide (`lucide-static`, `lucide-react`)

* **Gap in the matrix.** R41: the repository draws three icon sets by hand (108 named drawings on a 16-unit grid in the desktop, 26 exports on a 24-unit grid in mobile-ui, 5 line icons and a brand mark in the kit),
  and by meaning they lack play, save, hash, trend, checklist and image. None of the 30 tracked `package.json` files lists an icon package (a case-insensitive
  search for lucide, react-icons, heroicons, phosphor, tabler, fontawesome and feather found no match [A]; the command is under Reproduce).
* **Would duplicate.** The 134 drawings of the two big sets and their grids, adding a third visual language unless it replaced them.
* **Licence.** The package is ISC. The repository's licence file is the ISC text plus an MIT notice for the icons derived from the Feather project, so shipping any of those icons needs both notices, and the
  repository's rule is to credit a lifted source in the Credits of `README.md`.
* **Maintenance.** 109 stable releases in a year; the latest, 1.91.0, is dated 2026-12-12; the repository was pushed on 2026-12-14 with 429 commits in 90 days. The prototype used 0.468.0 (2024-12-05).
* **Tauri and phone.** No lookbehind in the six-icon bundle [A]; peers accept React 19. Neither engine was run [N].
* **Bundle.** Six icons through `lucide-react` are 2.3 KiB gzip [A, estimate]. `lucide-static` is SVG files and no JavaScript: 60.1 MB unpacked for 1.91.0, which is a download size and not a bundle size.
* **Effort against extending the kit.** Drawing six icons on the existing 16-unit grid is a small task (an estimate, not a measurement); no row needs more.
* **Fallback.** The existing sets, unchanged.
* **Uncertain.** Whether Lucide's strokes match the repository's 1.4-unit line was not compared [N].
* **Sources.** `https://registry.npmjs.org/lucide-static` and `https://registry.npmjs.org/lucide-react`; `https://api.github.com/repos/lucide-icons/lucide` and its `/license`, `/releases/latest` and
  `/commits?since=2026-09-15T00:00:00Z`; `https://github.com/lucide-icons/lucide/blob/main/LICENSE`;
  `https://api.github.com/advisories?ecosystem=npm&affects=lucide-static%400.468.0` and `...affects=lucide-static%401.91.0`. All read 2026-12-14.

## What must be true before a dependency is proposed

1. A row of the matrix has a verified gap that an extension of the kit cannot fill, shown by a failing test or a measurement and not by a library's feature list.
2. The extension was estimated against the library with the sizes above, in the real build and not only in the scratch build, using `docs/perf-baseline.md`.
3. The built chunks pass the product's own scan for both lookbehind forms without a new exception, or a decision records the exception.
4. The licence text and any notice duty are in the Credits of `README.md`, and the transitive licences were read (not done here [N]).
5. An exit path exists: how the controls it draws would be replaced by the kit's own.
6. A separate decision in `docs/decisions/` records it, as #1106 says, and the owner has agreed.

## Reproduce

```sh
# Registry (one file per package; scoped names use %2F):
curl -sS --fail --user-agent "reuse-matrix-check" "https://registry.npmjs.org/streamdown" -o <a file for the response>
# Repository, licence file, latest release, commits in the 90 days, advisories (each needs the GitHub CLI signed in):
gh api repos/vercel/streamdown
gh api repos/vercel/streamdown/license --jq .content | base64 --decode
gh api repos/vercel/streamdown/releases/latest
gh api --paginate "repos/vercel/streamdown/commits?since=2026-09-15T00:00:00Z&path=packages/streamdown" --jq '.[].sha' | wc -l
gh api -X GET /advisories -f ecosystem=npm -f "affects=streamdown@2.8.3" -f per_page=100 --jq length
# Bundles, the lookbehind scan and which package holds each token:
node docs/ux/m0/1109/tools/measure-bundles.mjs --work <scratch folder outside the repository>
# No icon package in any manifest (exit status 1 means no match) and the only manifest that lists react-markdown:
git grep -il -E "lucide|react-icons|heroicons|phosphor|tabler|fontawesome|feather" 7b3b0ee71f3c14c26f3da0b813add099923a7df3 -- '*package.json'
git grep -l '"react-markdown"' 7b3b0ee71f3c14c26f3da0b813add099923a7df3 -- '*package.json'
```

The numbers in the tables are those read on 2026-12-14; a later run will differ, which is the point of dating them.
