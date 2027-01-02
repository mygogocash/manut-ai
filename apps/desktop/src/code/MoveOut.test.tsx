// Move it out's note and the chat's ask for a secret (item 293b), drawn with react-dom/server from props, and their buttons read from
// the elements they return (both views use no hooks).
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { MoveOutView, type MoveOutProps } from "./MoveOut";
import { SecretNeedView, expireSent, stillNeeded, type SecretNeedProps } from "./SecretNeed";
import type { Need } from "./preview";

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}

const ASK = { id: "m1", file: "src/pay.ts", line: 12, name: "STRIPE_KEY", before: 'const stripeKey = "••••";', after: 'const stripeKey = (process.env.STRIPE_KEY ?? "");' };
const move = (over: Partial<MoveOutProps> = {}): MoveOutProps => ({
  file: "src/pay.ts",
  ask: null,
  moved: null,
  why: null,
  busy: false,
  onStart: vi.fn(),
  onRename: vi.fn(),
  onYes: vi.fn(),
  onCancel: vi.fn(),
  ...over,
});
const moveHtml = (p: MoveOutProps) => renderToString(createElement(MoveOutView, p));
const moveId = (p: MoveOutProps, id: string) => drawn(MoveOutView(p)).filter((e) => e.props["data-testid"] === id);

afterEach(() => setLang("en"));

/** Runs `fn` with a form whose fields read `values`, as the browser's FormData would. */
function withForm(value: string | Record<string, string>, fn: () => void) {
  const real = globalThis.FormData;
  (globalThis as { FormData: unknown }).FormData = class {
    get(key: string) {
      return typeof value === "string" ? value : (value[key] ?? null);
    }
  };
  try {
    fn();
  } finally {
    (globalThis as { FormData: unknown }).FormData = real;
  }
}

describe("Move it out", () => {
  it("starts as one link, which asks the shell", () => {
    const p = move();
    const [start] = moveId(p, "kit-move-start");
    expect(start.props.children).toBe("Move it out");
    (start.props.onClick as () => void)();
    expect(p.onStart).toHaveBeenCalledTimes(1);
  });

  it("asks with the exact file, line and variable, and shows the key only masked", () => {
    const html = moveHtml(move({ ask: ASK }));
    expect(html).toContain("Move the key in src/pay.ts, line 12, into this Mac&#x27;s keychain as STRIPE_KEY?");
    expect(html).toContain("process.env.STRIPE_KEY");
    expect(html).toContain("Kit never sees the key");
    expect(html).toContain("only the preview runs with it.");
    expect(html).not.toContain("allowed lane commands");
    expect(moveId(move({ ask: ASK }), "kit-move-start")).toHaveLength(0);
  });

  it("settles with Move it out, takes it back with Cancel, and a new name is a new ask", () => {
    const p = move({ ask: ASK });
    (moveId(p, "kit-move-yes")[0].props.onClick as () => void)();
    (moveId(p, "kit-move-cancel")[0].props.onClick as () => void)();
    expect(p.onYes).toHaveBeenCalledTimes(1);
    expect(p.onCancel).toHaveBeenCalledTimes(1);
    const form = moveId(p, "kit-move-name-form")[0];
    withForm("PAY_KEY", () => (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {}, currentTarget: {} }));
    expect(p.onRename).toHaveBeenCalledWith("PAY_KEY");
  });

  it("says why it could not move, by the shell's word, and that a commit still asks once moved", () => {
    expect(moveHtml(move({ why: "unsupported" }))).toContain('JavaScript, TypeScript, Ruby, Python with import os, Go with import &quot;os&quot;, .env, or JSON');
    expect(moveHtml(move({ why: "changed" }))).toContain("src/pay.ts changed after you were asked. Nothing was moved.");
    expect(moveHtml(move({ why: "keychain" }))).toContain("The key couldn&#x27;t be moved. src/pay.ts is as it was.");
    const done = moveHtml(move({ moved: "STRIPE_KEY" }));
    expect(done).toContain("Moved to this Mac&#x27;s keychain as STRIPE_KEY.");
    expect(done).toContain("a commit or push still asks");
  });

  it("shows multiple keys in one ask, submits all renamed variables together, and summarizes all moved names", () => {
    const multiAsk = {
      id: "m2",
      file: ".env",
      line: 1,
      name: "STRIPE_KEY",
      before: "STRIPE_KEY=••••",
      after: "# STRIPE_KEY moved to keychain",
      items: [
        { line: 1, name: "STRIPE_KEY", before: "STRIPE_KEY=••••", after: "# STRIPE_KEY moved to keychain" },
        { line: 2, name: "WEBHOOK_SECRET", before: "WEBHOOK_SECRET=••••", after: "# WEBHOOK_SECRET moved to keychain" },
      ],
    };
    const p = move({ file: ".env", ask: multiAsk });
    const html = moveHtml(p);
    expect(html).toContain("Move 2 keys in .env into this Mac&#x27;s keychain?");
    expect(html).toContain("only the preview runs with them.");
    expect(html).not.toContain("allowed lane commands");
    expect(html).toContain("Line 1 as STRIPE_KEY");
    expect(html).toContain("Line 2 as WEBHOOK_SECRET");
    expect(html).toContain("Move 2 out");
    expect(moveId(p, "kit-move-item")).toHaveLength(2);
    const form = moveId(p, "kit-move-name-form")[0];
    withForm({ "name-0": "PAY_KEY", "name-1": "HOOK_KEY" }, () =>
      (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {}, currentTarget: {} }),
    );
    expect(p.onRename).toHaveBeenCalledWith(["PAY_KEY", "HOOK_KEY"]);
    const done = moveHtml(move({ file: ".env", moved: ["PAY_KEY", "HOOK_KEY"] }));
    expect(done).toContain("Moved 2 keys to this Mac&#x27;s keychain as PAY_KEY, HOOK_KEY.");
  });

  it("says it in Japanese too", () => {
    setLang("ja");
    expect(moveHtml(move({ ask: ASK }))).toContain("src/pay.tsの12行目のキーを、STRIPE_KEYとしてこのMacのキーチェーンに移しますか?");
  });
});

const STRIPE: Need = { name: "STRIPE_SECRET_KEY", kind: "key" };
const SHOP: Need = { name: "PROMPTPAY_SHOP_ID", kind: "shop_id" };
const need = (over: Partial<SecretNeedProps> = {}): SecretNeedProps => ({ needs: [STRIPE], onSave: vi.fn(), onLater: vi.fn(), ...over });
const needId = (p: SecretNeedProps, id: string) => drawn(SecretNeedView(p)).filter((e) => e.props["data-testid"] === id);

describe("Kit needing a secret, in the chat", () => {
  it("says nothing when the change reads no secret the project lacks", () => {
    expect(renderToString(createElement(SecretNeedView, need({ needs: [] })))).toBe("");
  });

  it("asks for each name in a password field and says Kit never sees it", () => {
    const html = renderToString(createElement(SecretNeedView, need()));
    expect(html).toContain("Kit&#x27;s change reads STRIPE_SECRET_KEY.");
    expect(html).toContain("Kit never sees it, and nothing is sent to Kit.");
    expect(html).toContain("Only the preview runs with it");
    expect(html).not.toContain("allowed lane commands");
    const [input] = needId(need(), "secret-need-input");
    expect(input.props).toMatchObject({ type: "password", autoComplete: "off" });
  });

  it("hands the typed value on once and empties the field; Not now puts the name off", () => {
    const p = need();
    const reset = vi.fn();
    withForm("made-up-value", () => (needId(p, "secret-need-row")[0].props.onSubmit as (e: unknown) => void)({ preventDefault() {}, currentTarget: { reset } }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(p.onSave).toHaveBeenCalledWith("STRIPE_SECRET_KEY", "made-up-value");
    (needId(p, "secret-need-later")[0].props.onClick as () => void)();
    expect(p.onLater).toHaveBeenCalledWith("STRIPE_SECRET_KEY");
  });

  it("asks only for names neither kept nor put off", () => {
    expect(stillNeeded([SHOP, STRIPE], ["PROMPTPAY_SHOP_ID"], undefined)).toEqual([STRIPE]);
    expect(stillNeeded([SHOP, STRIPE], [], new Set(["STRIPE_SECRET_KEY"]))).toEqual([SHOP]);
  });

  it("stops bridging a saved name once the keychain's own list shows it, so a later removal asks again", () => {
    expect(expireSent(["STRIPE_SECRET_KEY"], [])).toEqual(["STRIPE_SECRET_KEY"]);
    const gone = expireSent(["STRIPE_SECRET_KEY", "PROMPTPAY_SHOP_ID"], ["STRIPE_SECRET_KEY"]);
    expect(gone).toEqual(["PROMPTPAY_SHOP_ID"]);
    // the value is removed later: kept no longer lists it and nothing hides it
    expect(stillNeeded([STRIPE], [], undefined)).toEqual([STRIPE]);
  });
});
