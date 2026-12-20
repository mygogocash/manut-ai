# Fixtures: the made-up data each path starts from

Every name, message, price and project here is made up for this study. Nothing comes from a real shop, customer or account.
`../baseline/fixtures.test.mjs` checks that each file holds what the runner and the script read from it.

| File | Path | Holds |
| --- | --- | --- |
| `first-reply.json` | first-reply | the shop ร้านขนมบ้านใบเตย, the customer คุณเมย์ on LINE, the customer's message about a 17.30 น. pickup, the draft reply and the edited reply, and what the base revision can load |
| `owner-engineer.json` | owner-engineer | the project oven-web, the lane's first message, the owner's unsent note, the preview's address and page, the wrong price (5900 satang shown, 59000 satang right) and the note on it |
| `bakery-menu.html` | owner-engineer | the menu page the preview shows: three cakes with prices, the wrong one `#price-pandan-chiffon` at ฿59 |
| `parallel-lanes.json` | parallel | the ten lanes' first messages, which lane is open first (1) and which is stale (7), and the unsent instruction in lane 1 |

Each JSON file's `atRevision` names a revision and says what that revision can and cannot load. At 7b3b0ee71 the first reply's
customer, message and recipient cannot be loaded at all (below); the other two load whole.

## How a path reaches its starting state

The one way that works for all three paths at 7b3b0ee71 is the runner's hand-over, which makes the state with the same setup the
automated runs use and leaves a window open for the participant:

```sh
node docs/ux/m0/1107/baseline/run.mjs --hand first-reply      # or owner-engineer, or parallel
```

It needs `pnpm install` and Playwright's Chromium (`pnpm -C apps/desktop exec playwright install chromium`). The hand-over was
not run on the machine that made this baseline, because it opens a window there; its setup is the code every automated run used
(`../baseline/paths.mjs`), and only the visible window is new.

### first-reply

A fresh app with nothing stored, in Practice mode, at 1280 by 820, Thai locale, Bangkok time.

- **By hand**, without the runner: start the app with `pnpm -C apps/desktop exec vite --host 127.0.0.1 --port 5391 --strictPort`
  from the repository's root with `VITE_MANUT_BRIDGE=` (empty) in front of it, which the app reads as no bridge even when a local
  `.env` file names one (`apps/desktop/src/lib/bridge.ts:15`), and open `http://127.0.0.1:5391/` in a new private window, so
  nothing from an earlier session is stored. The welcome screen is the starting state.
- **What 7b3b0ee71 cannot load**: the customer, their message and the recipient. Practice's only editable reply is a scripted ask,
  `Reply to Mali by email: "Your logo files will arrive tomorrow morning."` (`apps/desktop/src/runtime/mock/seed.ts:83-84`),
  reached by typing `/approve` in Manut's chat. Only its words can be changed. So the participant meets คุณเมย์ only on the task
  card, and the screen names Mali; script.md says how that is scored. #1111 owns a sample reply that loads offline.

### owner-engineer

The project `/home/you/code/oven-web` on `main`, with one lane, "Show the cake prices in baht on the menu page.", whose turn has
ended ("Not run yet"), open in the Simple view. The runner makes it this way (`../baseline/paths.mjs`, `owner-engineer.setup`):

1. It stores a returning person's choices, the keys the app itself writes: first run done, the ChatGPT offer answered, the Code
   page visited, the Simple view chosen, quiet hours off and English. The repository's browser specs seed the same keys
   (`apps/desktop/playwright.config.ts`, and `apps/desktop/e2e/first-run.spec.ts:11` for the offer).
2. It puts the preview picker in every frame, as the desktop shell does in the app, assembled as
   `apps/desktop/e2e/design-mode.ts` does: `apps/desktop/src/code/designModeScript.js` with its policy and the secret masks filled
   in. The browser build has no shell, so without this Design cannot pick.
3. It sets the stand-in preview host (`apps/desktop/src/code/previewHost.ts`) to serve, with the 600 ms start the repository's
   design-mode helper uses (`apps/desktop/e2e/design-mode.ts:43`), and answers the preview's address, `http://localhost:5373/`,
   with `bakery-menu.html` itself, with its character set, so ฿ arrives whole.
4. It starts the lane through the page's sessions store on the stand-in session host (`apps/desktop/src/sessions/host.mock.ts`),
   as `apps/desktop/e2e/lane-owner.spec.ts` does, waits until the sidebar says the lane is not tested yet, and opens it from the
   sidebar as a person would.

There is no route by hand at 7b3b0ee71 that does not use the browser's developer console for steps 2 to 4, so use the hand-over.

### parallel

The same project with ten lanes started from `parallel-lanes.json`, in order: nine whose 14 tests passed, and lane 7, "Add an
allergy note under each cake.", whose code changed after its test passed, so its result is of older code. Lane 1 is open in the
Developer view. The runner makes it this way (`../baseline/paths.mjs`, `parallel.setup`):

1. The same stored choices as owner-engineer, with the Developer view.
2. Ten lanes started through the page's sessions store, then the stand-in host's scripted turn `/kit pass` in each (a change to
   the stand-in project's checkout.tsx and 14 tests passing, `apps/desktop/src/sessions/host.mock.ts:2611`), then `/kit shop` in
   lane 7 (one more change after its tests ran, `apps/desktop/src/sessions/host.mock.ts:2594`), which makes the lane's test state
   stale (`apps/desktop/src/code/lane.ts:227-231`).
3. It waits until the sidebar shows nine lanes checked and lane 7 not checked, then opens lane 1 from the sidebar.

As with owner-engineer, use the hand-over: the lanes come from the stand-in host's test hooks.
