// The choice of view's name, its two values and what each of them draws (items 251a and 251b; `docs/code-editor.md`, "The owner's view of
// Kit's work"). It is kept apart from `codeView.ts`, which reads the choice from this Mac's storage and may write a default, because the lane's
// own window reaches this file: that window's import graph is pinned (`windows/secondary.test.ts`), so this file imports nothing at all.
export const CODE_VIEW_KEY = "manut.code.view";
export const CODE_VIEWS = ["owner", "developer"] as const;
export type CodeView = (typeof CODE_VIEWS)[number];
export const isCodeView = (v: unknown): v is CodeView => (CODE_VIEWS as readonly unknown[]).includes(v);

/** Whether `view` draws the code: the pane beside a lane's chat, and every control of a lane that is about the code. The owner's view is
 *  Kit's note and its one button, and the developer's is the owner's with the code added. One question for every screen to ask, so that
 *  the lane's header, its body, its window, the keys and the palette cannot disagree about which view has a pane. */
export const showsCode = (view: CodeView): boolean => view === "developer";
