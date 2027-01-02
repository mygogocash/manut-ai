// "No secret in the preview", drawn with react-dom/server from props, and its buttons read from the elements it returns
// (the view uses no hooks). The project is the canvas's northlight-portal, whose checkout reads a PromptPay shop ID.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { Need } from "./preview";
import { PreviewSampleView, type PreviewSampleProps } from "./PreviewSample";

const SHOP: Need = { name: "PROMPTPAY_ID", kind: "shop_id" };
const STRIPE: Need = { name: "STRIPE_SECRET_KEY", kind: "key" };

const props = (over: Partial<PreviewSampleProps> = {}): PreviewSampleProps => ({ needs: [SHOP], asked: null, onAdd: vi.fn(), ...over });

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byId = (p: PreviewSampleProps, id: string) => drawn(PreviewSampleView(p)).filter((e) => e.props["data-testid"] === id);
const html = (p: PreviewSampleProps) => renderToString(createElement(PreviewSampleView, p));

afterEach(() => setLang("en"));

describe("a preview on a sample", () => {
  it("says nothing when no secret is missing", () => {
    expect(html(props({ needs: [] }))).toBe("");
  });

  it("says what the canvas says for the merchant ID: it is a sample, and Add the merchant ID", () => {
    const out = html(props());
    expect(out).toContain("Preview");
    expect(out).toContain("Sample");
    expect(out).toContain("The preview has no merchant ID yet, so the QR code is a sample.");
    expect(out).toContain("Add the merchant ID");
  });

  it("leaves out the band that names it where the place says so itself, and keeps each row as it is", () => {
    expect(html(props())).toContain('class="band"');
    const bare = html(props({ bare: true }));
    expect(bare).not.toContain('class="band"');
    expect(bare).toContain("The preview has no merchant ID yet, so the QR code is a sample.");
    expect(bare).toContain("Add the merchant ID");
    expect(byId(props({ bare: true }), "kit-sample")).toHaveLength(1);
    // nothing to show is nothing, bare or not
    expect(html(props({ needs: [], bare: true }))).toBe("");
  });

  it("names any other secret by the variable the code reads", () => {
    const out = html(props({ needs: [SHOP, STRIPE] }));
    expect(out).toContain("The preview has no value for STRIPE_SECRET_KEY yet, so what needs it is a sample.");
    expect(out).toContain("Add the value");
    expect(byId(props({ needs: [SHOP, STRIPE] }), "kit-sample")).toHaveLength(2);
  });

  it("keeps the keychain's note until Add is pressed, then says where a real value lives where nothing can keep one", () => {
    expect(html(props())).not.toContain("keychain");
    const p = props();
    (byId(p, "kit-sample-add")[0].props.onClick as () => void)();
    expect(p.onAdd).toHaveBeenCalledWith("PROMPTPAY_ID");
    const out = html(props({ asked: "PROMPTPAY_ID" }));
    expect(out).toContain("A real value is kept in this Mac&#x27;s keychain");
    expect(out).toContain("a test payment can&#x27;t reach your account");
    expect(out).not.toContain("kit-sample-input");
  });

  it("puts the note under the secret that was asked about only", () => {
    const out = html(props({ needs: [SHOP, STRIPE], asked: "STRIPE_SECRET_KEY" }));
    expect(out.match(/data-testid="kit-sample-vault"/g)).toHaveLength(1);
    expect(out.indexOf("kit-sample-vault")).toBeGreaterThan(out.indexOf("STRIPE_SECRET_KEY"));
  });

  it("never shows a sample value or a secret's value: only the name", () => {
    const out = html(props({ needs: [SHOP, STRIPE] }));
    expect(out).not.toContain("0000000000");
    expect(out).not.toContain("sample-value");
  });

  it("item 293: Add opens a password field whose value goes to the keychain once, and the page keeps no copy", () => {
    const onSave = vi.fn();
    const p = props({ asked: "PROMPTPAY_ID", onSave, onCancel: vi.fn() });
    const out = html(p);
    expect(out).toContain('type="password"');
    expect(out).toContain('autoComplete="off"');
    expect(out).toContain("It goes into this Mac&#x27;s keychain, never a file.");
    expect(out).toContain("only the preview gets it.");
    expect(out).not.toContain("allowed lane commands");
    expect(out).toContain("Keep in keychain");
    // the submit reads the field, empties it at once and hands the value on; a blank field hands nothing
    const form = byId(p, "kit-sample-form")[0];
    let reset = 0;
    const submit = (value: string) => {
      const target = { reset: () => reset++ } as unknown as HTMLFormElement;
      const real = globalThis.FormData;
      (globalThis as { FormData: unknown }).FormData = class {
        get = () => value;
      };
      try {
        (form.props.onSubmit as (e: unknown) => void)({ preventDefault: () => undefined, currentTarget: target });
      } finally {
        (globalThis as { FormData: unknown }).FormData = real;
      }
    };
    submit("made-up-1234");
    expect(onSave).toHaveBeenCalledWith("PROMPTPAY_ID", "made-up-1234");
    submit("   ");
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(reset).toBe(2);
    // a save the shell refused says so, and nothing was kept
    expect(html(props({ asked: "PROMPTPAY_ID", onSave, failed: "keychain" }))).toContain("It could not be kept in the keychain. Nothing was saved.");
  });

  it("item 293: a secret kept in the keychain is named with Keychain and Remove, never with its value", () => {
    const onRemove = vi.fn();
    const p = props({ needs: [STRIPE], kept: [SHOP], onRemove });
    const out = html(p);
    expect(out).toContain("Keychain");
    expect(out).toContain("The preview runs with your value for PROMPTPAY_ID, kept in this Mac&#x27;s keychain.");
    expect(byId(p, "kit-sample-kept")).toHaveLength(1);
    expect(byId(p, "kit-sample")).toHaveLength(1);
    (byId(p, "kit-sample-remove")[0].props.onClick as () => void)();
    expect(onRemove).toHaveBeenCalledWith("PROMPTPAY_ID");
    // only kept ones: the rows still show
    expect(html(props({ needs: [], kept: [SHOP] }))).toContain("kit-sample-kept");
  });

  it("is in all four languages", () => {
    for (const [lang, words] of [["ko", "가맹점 ID 추가"], ["ja", "マーチャント ID を追加"], ["zh", "添加商户 ID"]] as const) {
      setLang(lang);
      expect(html(props()), lang).toContain(words);
    }
  });
});
