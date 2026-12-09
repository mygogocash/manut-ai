// @vitest-environment jsdom
// The account menu's languages (CodeRabbit on #733): a pick of the language already shown still reaches the store, because the
// store's `switchLang` lets the newest pick win, so it is how a person takes back an earlier pick that is still loading.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountMenu } from "./AccountMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the account menu's language list", () => {
  afterEach(() => void (document.body.innerHTML = ""));

  it("passes on a pick of the language already shown, so it can cancel a pending pick of another", async () => {
    const onLanguage = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <AccountMenu account={{ name: "Fon", initial: "F" }} settings={false} lang="en" signedIn={false} onSettings={() => {}} onLanguage={onLanguage} onKeySheet={() => {}} onReport={() => {}} onSignOut={() => {}} startOpen startStep="lang" />,
      ),
    );
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="acct-lang-en"]')!.click());
    expect(onLanguage).toHaveBeenCalledExactlyOnceWith("en");
    await act(async () => root.unmount());
  });
});
