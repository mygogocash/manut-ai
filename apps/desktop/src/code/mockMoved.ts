// What the mock host answers for the main branch moving (MockHost.mainMoved in src/sessions/host.ts), so the state can be
// seen in a browser, where there is no shell to run git. It is the canvas's project: the lane kit/promptpay-qr changed
// three files while main changed README.md and src/checkout.tsx, so one file needs both changes. A spec swaps it with
// `window.__manutMoved`. Those three are the project's own folder's; a lane's folder is given them only once the lane has work
// of its own (`MockHost.mainMoved`, item 358), so a lane that has changed nothing has no file that needs both changes, as in
// the shell.
import type { GitView } from "./moved";

export const MOCK_MOVED_ROOT = "/home/you/code/northlight-portal";

const CHECKOUT_THEIRS = [
  "diff --git a/src/checkout.tsx b/src/checkout.tsx",
  "index 1a2b3c4..5d6e7f8 100644",
  "--- a/src/checkout.tsx",
  "+++ b/src/checkout.tsx",
  "@@ -12,5 +12,6 @@ export function Checkout({ invoice }: Props) {",
  " export function Checkout({ invoice }: Props) {",
  "-  const total = invoice.items.reduce(sum, 0);",
  "+  const total = invoice.items.reduce(sum, 0) + vat(invoice);",
  "+  const note = t(\"checkout.vatIncluded\");",
  "   return <PayByTransfer amount={total} />;",
  " }",
  "",
].join("\n");

const CHECKOUT_OURS = [
  "diff --git a/src/checkout.tsx b/src/checkout.tsx",
  "index 1a2b3c4..9f8e7d6 100644",
  "--- a/src/checkout.tsx",
  "+++ b/src/checkout.tsx",
  "@@ -12,5 +12,11 @@ export function Checkout({ invoice }: Props) {",
  " export function Checkout({ invoice }: Props) {",
  "   const total = invoice.items.reduce(sum, 0);",
  "-  return <PayByTransfer amount={total} />;",
  "+  const qr = promptPayQR(PAYEE_ID, total);",
  "+  return (",
  "+    <PayPanel amount={total}>",
  "+      <QRCode value={qr} label=\"Scan to pay\" />",
  "+    </PayPanel>",
  "+  );",
  " }",
  "",
].join("\n");

/** Two short diffs of a path both sides changed that the canvas holds no text for, which a lane's own edit can make overlap (item 358): main's
 *  change and the lane's, in the form git prints them, so "Show me both" has something to draw side by side. */
export function mockSides(path: string): GitView["both"][number] {
  const head = [`diff --git a/${path} b/${path}`, "index 3a4b5c6..7d8e9f0 100644", `--- a/${path}`, `+++ b/${path}`, "@@ -1,2 +1,2 @@", " # Northlight portal"];
  return {
    path,
    theirs: [...head, "-Takes bank transfers.", "+Takes bank transfers and cards.", ""].join("\n"),
    ours: [...head, "-Takes bank transfers.", "+Takes bank transfers and PromptPay.", ""].join("\n"),
  };
}

export const MOCK_MOVED: GitView = {
  branch: "kit/promptpay-qr",
  base: "main",
  tip: "b3c5d7e9f1a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0",
  fork: "a1b3c5d7e9f0a2b4c6d8e0f1a3b5c7d9e1f3a5b7",
  ours: ["src/checkout.tsx", "src/promptpay.ts", "tests/checkout.test.ts"],
  theirs: ["README.md", "src/checkout.tsx"],
  same: [],
  both: [{ path: "src/checkout.tsx", theirs: CHECKOUT_THEIRS, ours: CHECKOUT_OURS }],
};
