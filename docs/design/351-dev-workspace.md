# Item 351: the Code room's Developer view as one workspace

The owner, 8 Dec 2026, from the review on #819: the Developer view should be laid out as AI IDEs lay theirs out, a full-height
workspace with the lanes down the left, the open lane's chat in the centre, its pane on the right and the terminals along the
bottom, rather than a page 736px wide whose bands stack down it. Simple view does not change.

## What was there (the "before" pictures)

`docs/design/351-shots/before-code-1440.png`, `before-code-1024.png` (the Code page in Developer view with three lanes) and
`before-lane-1440.png`, `before-lane-1024.png` (a lane open, its pane on Files, the terminals shown), taken in Practice in
a browser by Playwright.

- **The Code page** was a 736px reading column, centred in a window up to 1244px wide beside the side menu, with
  Kit's panel (the Lanes band) first and then, stacked below it and reached only by scrolling, the coding sessions
  (Terminals), the Tasks row, Phone simulators and the coding plans. At 1440 a third of the width was empty on each side,
  and three lanes already filled the window's height, so Terminals and everything after it was out of sight.
- **An open lane** already was most of a workspace: the side menu lists the project's lanes under the project's name, the
  chat stands in the centre, the pane (Diff, Preview, Tests, Files) beside it with a drag handle between them, and the
  terminal panel along the bottom that ⌃\` shows and hides, with its own drag handle. Nothing scrolled the window. What
  it lacked was a size per project: the pane's width and the panel's height were one value for the whole Mac, so a project
  where the terminals matter and one where the diff matters fought over the same sizes.

## Where the lane list lives: the side menu

The side menu is the workspace's left column, and the Code page draws no column of lanes of its own beside it.

- It already lists each project's lanes, with the shown project first, a row per lane with its state's dot, and it is
  there whatever the main column shows, so the lanes stay in reach while a lane is open, which is when they are needed
  to go from one to the next (the previous and next lane keys step through the same rows).
- It is already resizable (its edge, `SIDE_MIN` 176 to `SIDE_MAX` 360) and hides with its own key, as an IDE's
  explorer does.
- A second column on the Code page would have put two lists of the same lanes side by side on every visit, and a column
  drawn only on the Code page would vanish as soon as a lane opened. Replacing the side menu while the Code room shows
  would have taken the app's other rooms out of reach and moved what a person knows from every other page.

The Code page's own lane rows (353's one-line rows, in Kit's panel) stay as the centre's first tab when no lane is open:
the overview of every lane with its state, its branch and what waits on the person (merge, review, kept lanes), which
the side menu's one-line rows have no room for. It is the IDE's agent overview, not a second navigation column.

## The layout

At 1440 x 900 (the side menu at 196px, its default until item 381b made it 260px):

```
+--------------+----------------------------------------------------------------------------+
| side menu    | Code                               [Simple|Developer]  [New project]       |  top bar
|              +----------------------------------------------------------------------------+
| New chat     | [Lanes] [Terminals] [Phone simulators] [Coding plans]  Tasks GitHub GitLab + |  tab strip
| ...          +----------------------------------------------------------------------------+
| northlight   |                                                                            |
|  * lane 1    |  the tab's own body, the full width, scrolling on its own                  |
|  * lane 2    |  (Lanes: Kit's panel, the lane rows, Board)                                 |
|  * lane 3    |                                                                            |
|              +=========================== drag, arrows ==================================+
|              | terminals: tabs, panes (shown and hidden by ⌃`)                            |
| Code         |                                                                            |
+--------------+----------------------------------------------------------------------------+
```

A lane open (its row pressed in the side menu or on the Lanes tab):

```
+--------------+-------------------------------------------+--+-----------------------------+
| side menu    | lane's header: title, branch, state, Put up for review, toggles          |
|              +-------------------------------------------+--+-----------------------------+
|  * lane 1  < |  chat (the newest line stays in view)     |||| pane: Diff Preview Tests Files|
|  * lane 2    |                                           |||| (scrolls on its own)          |
|              |  composer                                 ||||                              |
|              +============================ drag, arrows =================================+
|              | terminals (⌃`)                                                            |
+--------------+---------------------------------------------------------------------------+
```

At 1024 x 720 it is the same, narrower: the side menu keeps its width, the chat keeps at least 360px beside the pane (the
pane's container rule, `code/lanepane.css`), and below a lane column of 820px the pane goes under the chat as it did. The
tab strip stays one line at 1024: four short labels, the Tasks row and the + fit in 828px, and the labels scroll sideways
rather than wrap where a language's words are longer.

## Each region's size

| Region | Default | Minimum | Maximum | Kept |
| --- | --- | --- | --- | --- |
| Side menu (left) | 260px (`SIDE_DEFAULT`; 196px until item 381b) | `SIDE_MIN` 176 | `SIDE_MAX` 360 | for this Mac, as before |
| Chat (centre) | the rest | 360px (the pane's container rule) | the rest | not kept: it is what is left |
| Pane (right) | the CSS basis, 380px (520px on a wide view) | `PANE_MIN` 240 | `PANE_MAX` 880 | per workspace and project |
| Terminals (bottom) | `PANEL_H_DEFAULT` 260px | `PANEL_H_MIN` 120 | `PANEL_H_MAX` 1600, and never more than the window less `ABOVE_MIN` 160 | per workspace and project |
| Code page's tab | Lanes | | | per workspace (the project is left out: adding a folder from the Terminals tab changes the project shown, and the page would turn to Lanes) |

The side menu stays one width for the whole Mac: it is the app's, shown in every room, and a width that changed with the
project would move every room's left edge when a lane of another project opened.

Sizes are kept in `manut.code.workspace` (`src/code/workspaceSizes.ts`), keyed by the workspace's id and the project's root
folder (rule 5), at most `SCOPES_MAX` 64 of them, the least recently set dropped first (rule 6). A project never sized starts
from the last size set anywhere (the old Mac-wide value, which is still written), so a new project opens as the last one was
left. A stored value that is not a finite number, or a store that is not JSON, falls back to that default; a number out of
range is brought inside it.

The project of a size is the open lane's project folder while a lane is open, the Code page's shown project while the Code
page is open, and none (the Mac-wide value) anywhere else, where the terminal panel is all there is.

## Each edge

Every edge between regions is a `role="separator"` with `aria-valuenow`, `aria-valuemin` and `aria-valuemax`: a drag moves it, the
arrow keys move it 16px while it has the focus (64px with Shift), Enter or a double click gives it its default back, and every
move is held between its minimum and maximum. The pane's edge (`code/PaneEdge.tsx`) and the panel's (`terminal/Panel.tsx`)
had all of this but the per-project size and, on the panel, the minimum and maximum it announces. The panel's edge lacked Enter as well until 9 Dec
(CodeRabbit on #830). On the Code page the panel's edge takes no drag, key or double click (`aria-disabled`) until the lanes'
projects have been read once in the window, since the project it would write the height under can change when they arrive.

## Terminals, Tasks and Phone simulators

They were bands stacked below the lanes. Now Terminals, Phone simulators and Plans are tabs of the Code page's tab strip, a
`role="tablist"` whose arrow keys (and Home and End) move between the tabs and pick, and only the picked tab's body is shown.
Every other tab's body is drawn only while it is picked, except the Lanes tab's: it stays mounted behind the others, hidden (out
of sight, the tab order and the reader's tree), because Kit's panel in it owns the project's automatic jobs (Pull on focus, the
clean-up of merged folders) and the review drafts under its rows, which must go on and must not be lost while another tab is in
front (`keep` in `DevTabs.tsx`).
Tasks is a button at the strip's end:

- **Lanes**: Kit's panel (the first visit's cards while they last).
- **Terminals**: the coding sessions (`side-sessions`, as before), under their header's name and Collapse all.
- **Phone simulators**: only where this Mac's shell can list them.
- **Coding plans**: the coding plans' use, only where the runtime reads their logins.
- **Tasks** (not a tab): the Tasks row at the strip's end, since all it does is open the Tasks page.
- **New session's +** (not a tab): at the strip's very end, on every tab, with its menu aligned to its right edge. The Lanes tab's
  New lane, ⇧⌘N, Tasks' Start a lane and the palette open that menu wherever the page is, and the page stays on its tab, so a lane
  or job started from Lanes is listed there.

The shell's terminals are not a tab: they are the bottom panel, on every page as before. ⌃\` (`terminal` in `app/keys.ts`)
shows it, opening a first terminal when there is none, and hides it, and the panel keeps its height per project. Opening a
terminal (its + or a script) opens the panel.

Palette commands for the tabs would be cheap, but the palette's registry is item 354's this week; they are listed under
"Left" in the pull request.

## Simple view

Unchanged: the reading column with Kit's panel in its owner's form, no tab strip, no terminals, no Tasks, no phone
simulators and no plans. `data-view="owner"` and everything its specs assert stay as they were.
