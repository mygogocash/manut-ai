# Item 371 (#1088): The workspace's name and switcher

- Status: Accepted
- Date: 2026-12-23
- Scope: Desktop TypeScript UI (`apps/desktop/src/sidebar/`, `apps/desktop/src/onboarding/`, `apps/desktop/src/state/`, `apps/desktop/src/palette/`, `apps/desktop/src/i18n/`)

## Decision

| Area | Choice | Reason |
| --- | --- | --- |
| First-run workspace name sync | In `createStore.ts` `firstRunMake()`, after persisting local setup, push the typed workspace name to the active owned workspace via the existing `workspace.rename` op and apply a `shops.renamed` reducer update immediately (plus `loadShops()`). If `shops.list` had not yet loaded, retain a single-use `pendingFirstRunRename` cleared on sign-out, workspace switch, or first application. | Prevents the switcher from keeping a default name such as "My workspace" while never blocking offline or legacy local onboarding. |
| Equal workspace names in switcher | In `ShopSwitcher.tsx` `shopItems()`, keep unique-name rows unchanged (`Owner` / `Helper`) and disambiguate colliding display names with `{role} · {owner}` (or `{role} · {owner} #{n}` / `{role} #{n}` when role and owner also collide). | Tells equal workspace names apart cleanly across `WorkspaceMenu` and ⌘K without requiring API protocol changes. |
| Plain failed switch error | In `createStore.ts` `switchShop()`, catch switch failures and dispatch `shops.switchFailed` (`"Couldn't open {name}."`, or `"Couldn't open that workspace."` when unnamed) instead of forwarding raw transport error strings. | Aligns with `docs/design/redesign/flows/account.md` ("Switch workspace") and keeps the user in their current workspace. |
| ⌘K `"switch"` command | Add dedicated `apps/desktop/src/palette/workspaceSwitch.ts` imported by `palette/registry.ts` (`elsewhere: "shop-switch"`) and registered from `Sidebar.tsx` via `useWorkspaceSwitchPlace` (cleared on unmount and `onDraftGen`). | Lets users type `switch` (or a workspace name) in ⌘K to jump directly to any other workspace while reusing `shopItems` disambiguation. |
