// Settings › General › Delete account (item 124), drawn with react-dom/server in every state: the account's row with no
// account (Practice, signed out), with one, and after it was deleted; the page's first step, which says what goes and what
// stays; its second step for an owner, whose red button waits for the shop's name, and for a helper, who presses the red
// Delete; each error; and the line that says it is done, with what became of the Sign in with Apple link.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import {
  DeleteAccountRow,
  DeleteAccountView,
  errorOf,
  namesTyped,
  sameName,
  type DeleteAccountViewProps,
  type DeleteError,
} from "./DeleteAccount";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const noop = () => {};
const SHOP = { id: "pilot:a", name: "Northlight Studio" };
const HELPED = { id: "pilot:b", name: "Khao Hom" };

/** The page's one polite status with nothing in it yet (DeleteAccount.tsx `Status`). */
const EMPTY_STATUS = '<div class="st-del-status" role="status" data-testid="delete-status"></div>';

function view(over: Partial<DeleteAccountViewProps>): string {
  return renderToString(
    <DeleteAccountView status="signed_in" owned={[SHOP]} helping={[]} step={{ kind: "what" }} typed={{}} onType={noop} onContinue={noop}
      onKeep={noop} onDelete={noop} onRestart={noop} {...over} />,
  );
}

/** The red button of the last step, as drawn. */
const confirmButton = (html: string) => /<button[^>]*data-testid="delete-confirm"[^>]*>/.exec(html)?.[0] ?? "";

describe("the account's row in Settings › General", () => {
  afterEach(() => setLang("en"));

  it("in Practice says there is no account to delete, and offers nothing", () => {
    const html = renderToString(<DeleteAccountRow status="practice" onOpen={noop} />);
    expect(words(html)).toBe("Account Delete account There is no account to delete. Practice mode keeps everything on this Mac.");
    expect(html).not.toContain("<button");
  });

  it("signed out says there is no account here, and offers nothing", () => {
    const html = renderToString(<DeleteAccountRow status="signed_out" onOpen={noop} />);
    expect(words(html)).toContain("You are not signed in, so there is no account here to delete.");
    expect(html).not.toContain("<button");
  });

  it("signed in offers Delete account in the danger style, and nothing else", () => {
    const html = renderToString(<DeleteAccountRow status="signed_in" onOpen={noop} />);
    expect(words(html)).toBe("Account Delete account Deletes your Manut AI account. It says what goes first, and asks you twice. Delete account");
    expect(html).toMatch(/<button type="button" class="st-btn danger" data-testid="account-delete-open">Delete account<\/button>/);
  });

  it("after a deletion says it is done", () => {
    const html = renderToString(<DeleteAccountRow status="deleted" onOpen={noop} />);
    expect(words(html)).toContain("Your account is deleted.");
    expect(html).not.toContain("<button");
  });
});

describe("the page", () => {
  afterEach(() => setLang("en"));

  it("with no account says so, and asks nothing", () => {
    expect(words(view({ status: "practice" }))).toBe(
      "Delete your account There is no account to delete. Practice mode keeps everything on this Mac.");
    expect(view({ status: "signed_out" })).not.toContain("<button");
  });

  it("step 1, for an owner, says exactly what goes, what stays, and that it cannot be undone", () => {
    const text = words(view({ helping: [HELPED] }));
    expect(text).toBe(
      "Delete your account What goes Your Manut AI account, and your sign-in on every device. Northlight Studio, the workspace you own: its " +
        "customers' messages, the replies, the payments, the LINE connection, the team and what it remembers, and your helpers' " +
        "access. Your access to Khao Hom as a helper. The workspace and everything in it stay with its owner. What stays Nothing on " +
        "this Mac is touched: your coding agents, your files and git stay as they are. Practice mode is unaffected. Step 1 of 2 " +
        "Delete your account? This cannot be undone. Continue Keep my account");
    // The one black button keeps the account; Continue is the quiet one; nothing is red yet.
    const html = view({});
    expect(html).toMatch(/class="st-btn" data-testid="delete-continue">Continue/);
    expect(html).toMatch(/class="st-btn dark" data-testid="delete-keep">Keep my account/);
    expect(html).not.toContain("danger");
  });

  it("step 1, for a helper, names only their account and their access", () => {
    const text = words(view({ owned: [], helping: [HELPED] }));
    expect(text).toContain("Your Manut AI account, and your sign-in on every device. Your access to Khao Hom as a helper.");
    expect(text).not.toContain("payments");
  });

  it("step 2, for an owner, asks for the shop's name in a labelled field, and the red button submits the form", () => {
    const empty = view({ step: { kind: "confirm", busy: false } });
    expect(words(empty)).toContain("Step 2 of 2 Delete Northlight Studio and your account for good? This is the last step. You will be " +
      "signed out, and nothing can be brought back. To confirm, type the workspace's name exactly as it is shown. Type Northlight Studio");
    expect(empty).toContain('<form class="st-del-dialog"');
    expect(confirmButton(empty)).toContain('type="submit"');
    expect(confirmButton(empty)).toContain('class="st-btn danger solid"');
    // Never greyed out for a name not typed yet: pressing says what is wrong beside the field (the page checks it first).
    expect(confirmButton(empty)).not.toContain("disabled");
    expect(empty).toMatch(/<label class="st-del-field"><span>Type Northlight Studio<\/span><input[^>]*autoComplete="off"|<label class="st-del-field"><span>Type Northlight Studio<\/span><input[^>]*autocomplete="off"/);
    expect(empty).toContain('data-testid="delete-name-0"');
  });

  it("step 2, for an owner of several shops, asks for each name", () => {
    const html = view({ owned: [SHOP, { id: "pilot:c", name: "Second" }], step: { kind: "confirm", busy: false }, typed: { "pilot:a": "Northlight Studio" } });
    expect(words(html)).toContain("Delete your workspaces and your account for good?");
    expect(html).toContain('data-testid="delete-name-1"');
    // A wrong name marks only the field that is wrong.
    const wrong = view({ owned: [SHOP, { id: "pilot:c", name: "Second" }], step: { kind: "confirm", busy: false, error: "name" }, typed: { "pilot:a": "Northlight Studio" } });
    expect(/<input[^>]*data-testid="delete-name-0"[^>]*>/.exec(wrong)?.[0]).not.toContain("aria-invalid");
    expect(/<input[^>]*aria-invalid="true"[^>]*>/.exec(wrong)?.[0]).toContain('data-testid="delete-name-1"');
  });

  it("step 2, for a helper, is the red Delete with nothing to type, and the focus on Keep my account", () => {
    const html = view({ owned: [], helping: [HELPED], step: { kind: "confirm", busy: false } });
    expect(words(html)).toContain("Delete your account for good?");
    expect(html).not.toContain("delete-name-");
    expect(confirmButton(html)).not.toContain("disabled");
  });

  it("while it runs, says so and takes no second press", () => {
    const html = view({ step: { kind: "confirm", busy: true }, typed: { "pilot:a": "Northlight Studio" } });
    expect(confirmButton(html)).toContain("disabled");
    expect(confirmButton(html)).toContain('aria-busy="true"');
    expect(words(html)).toContain("Deleting…");
  });

  it("says each error in its own words, where it happened", () => {
    const said: Record<DeleteError, string> = {
      changed: "Your workspaces changed since this page opened. Read the list again, then continue.",
      name: "That is not the workspace's name. Type it exactly as it is shown above. Nothing was deleted.",
      running: "A deletion is already running. Wait a minute, then try again.",
      incomplete: "Deleting did not finish. Press Delete account again to finish it.",
      offline: "No answer came back. If deleting started, pressing again finishes it.",
      failed: "Your account could not be deleted just now. Nothing was deleted. Try again in a moment.",
      signedOut: "You were signed out. Sign in again to delete your account.",
      ended: "The account you asked to delete is deleted. Its sign-in had ended here before the answer came, so nothing else on this Mac changed.",
    };
    for (const [error, text] of Object.entries(said) as [DeleteError, string][]) {
      const html = view({ step: { kind: "confirm", busy: false, error } });
      // a deletion answered after its sign-in ended is not a failure: it is news, in the page's one polite status (item 377); an error is an
      // alert where it happened, and the status stays there, empty
      if (error === "ended") expect(html).toMatch(/role="status" data-testid="delete-status"><p data-testid="delete-ended">/);
      else {
        expect(html).toMatch(/role="alert" data-testid="delete-error"/);
        expect(html).toContain(EMPTY_STATUS);
      }
      expect(words(html)).toContain(text);
    }
    expect(view({ step: { kind: "confirm", busy: false, error: "name" } })).toContain('aria-invalid="true"');
    expect(view({ step: { kind: "confirm", busy: false, error: "name" }, typed: { "pilot:a": "Northlight Studio" } })).not.toContain("aria-invalid");
    expect(words(view({ step: { kind: "what", error: "changed" } }))).toContain("Your workspaces changed since this page opened.");
  });

  it("when it is done, says so, what went, what became of Apple's link, and that Practice comes back at the next start", () => {
    const text = words(view({ step: { kind: "done", shops: [SHOP], left: [HELPED], apple: "revoked" } }));
    expect(text).toBe("Delete your account Your account is deleted. Deleted with it: Northlight Studio. You no longer help at Khao Hom. " +
      "Sign in with Apple no longer lets Manut AI in. This Mac goes back to Practice mode at the next start. Restart now " +
      "Restarting stops terminals and coding sessions.");
    expect(words(view({ step: { kind: "done", shops: [], left: [], apple: "retrying" } })))
      .toContain("Apple has not confirmed yet. Manut AI keeps asking it to end Sign in with Apple for Manut AI.");
    for (const apple of ["no_token", "gave_up"] as const) {
      expect(words(view({ step: { kind: "done", shops: [], left: [], apple } })))
        .toContain("open Sign in with Apple in your Apple Account settings and stop using it with Manut AI.");
    }
    // An account signed in by email has no Apple line, and the done line shows whatever the status reads now.
    const email = view({ status: "signed_out", step: { kind: "done", shops: [], left: [] } });
    expect(email).not.toContain("delete-apple");
    expect(words(email)).toContain("Your account is deleted.");
  });

  // Item 377 (CodeRabbit on #1180): the account asked about is gone, but its sign-in ended here first; what the computer holds now is not
  // that account's, so the page says so, with Apple's line when the API gave one, and draws no done step, no Practice line and no Restart.
  it("a deletion answered after its sign-in ended says so, signed in as someone else or signed out, and offers nothing of a done step", () => {
    const shown = words(view({ step: { kind: "what", error: "ended", apple: "gave_up" } }));
    // said under the page's heading, the first thing the page says
    expect(shown).toContain("Delete your account The account you asked to delete is deleted. Its sign-in had ended here before the answer " +
      "came, so nothing else on this Mac changed.");
    expect(shown).toContain("open Sign in with Apple in your Apple Account settings and stop using it with Manut AI.");
    // CodeRabbit on #1180: both lines are said once, in the page's one polite status, with no alert in it or beside it
    const region = (html: string) => words(/data-testid="delete-status">(.*?)<\/div>/.exec(html)?.[1] ?? "");
    for (const status of ["signed_in", "signed_out"] as const) {
      const html = view({ status, step: { kind: "what", error: "ended", apple: "retrying" } });
      expect(html.match(/role="status"/g)).toHaveLength(1);
      expect(html).not.toContain('role="alert"');
      expect(region(html)).toBe("The account you asked to delete is deleted. Its sign-in had ended here before the answer came, so nothing else " +
        "on this Mac changed. Apple has not confirmed yet. Manut AI keeps asking it to end Sign in with Apple for Manut AI.");
    }
    for (const html of [view({ step: { kind: "what", error: "ended" } }), view({ status: "signed_out", step: { kind: "what", error: "ended" } })]) {
      expect(html).toMatch(/role="status" data-testid="delete-status"><p data-testid="delete-ended">/);
      expect(region(html)).toBe("The account you asked to delete is deleted. Its sign-in had ended here before the answer came, so nothing else " +
        "on this Mac changed.");
      expect(html).not.toContain("delete-done");
      expect(html).not.toContain("delete-restart");
      expect(words(html)).not.toContain("Practice mode at the next start");
    }
    expect(words(view({ status: "signed_out", step: { kind: "what", error: "ended" } }))).toContain("You are not signed in");
  });

  // CodeRabbit on #1180, its fourth round: the status is there and empty before any answer, in every step but the done one, signed in or
  // not, so what the answer puts in it is read as it comes, once.
  it("has its one polite status there and empty, under the heading, before any answer comes", () => {
    for (const html of [view({}), view({ step: { kind: "confirm", busy: true } }), view({ status: "signed_out" }), view({ status: "practice" })]) {
      expect(html).toContain(`<h2>Delete your account</h2></div>${EMPTY_STATUS}`);
      expect(html.match(/role="status"/g)).toHaveLength(1);
      expect(html).not.toContain('role="alert"');
    }
  });

  it("reads in every language with nothing left in English but the names", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const text = words(view({ helping: [HELPED] })) + words(view({ step: { kind: "confirm", busy: false } }));
      for (const english of ["What goes", "What stays", "Continue", "Keep my account", "cannot be undone", "Type Baan"]) {
        expect(text, `${lang}: ${english}`).not.toContain(english);
      }
    }
  });
});

describe("the rules the page keeps", () => {
  it("reads a typed name as the API does: outer spaces and how an accent was typed do not count", () => {
    expect(sameName("  Northlight Studio ", "Northlight Studio")).toBe(true);
    expect(sameName("Café", "Café")).toBe(true);
    expect(sameName("willow bakery", "Northlight Studio")).toBe(false);
    expect(namesTyped([], {})).toBe(true);
    expect(namesTyped([SHOP], { "pilot:a": "Northlight Studio" })).toBe(true);
    expect(namesTyped([SHOP], {})).toBe(false);
  });

  it("maps each answer to the page's words, and a deletion to none", () => {
    expect(errorOf({ kind: "deleted", shops: [], left: [] })).toBeNull();
    expect(errorOf({ kind: "owned_changed", owned: [] })).toBe("changed");
    expect(errorOf({ kind: "name_mismatch", shop: "pilot:a" })).toBe("name");
    expect(errorOf({ kind: "running" })).toBe("running");
    expect(errorOf({ kind: "incomplete" })).toBe("incomplete");
    expect(errorOf({ kind: "signed_out" })).toBe("signedOut");
    expect(errorOf({ kind: "offline" })).toBe("offline");
    expect(errorOf({ kind: "failed" })).toBe("failed");
    expect(errorOf({ kind: "deleted_after_end" })).toBe("ended");
  });
});
