// @vitest-environment jsdom
// Which member's page My team has open (memberShown.ts, item 381a), which the side menu reads to light that member's row and changes to
// go back to the team. It is a workspace's: the page of one is never told as open in another.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { shownMember, showMember, useMemberShown } from "./memberShown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  for (const shop of ["a", "b", null]) showMember(shop, null);
});

describe("the member whose page is open", () => {
  it("is known for the workspace it was opened in alone", () => {
    showMember("a", "nam");
    expect(shownMember("a")).toBe("nam");
    expect(shownMember("b")).toBeNull();
    expect(shownMember(null)).toBeNull();
    // the other workspace's page closing (its My team went away late) closes nothing here
    showMember("b", null);
    expect(shownMember("a")).toBe("nam");
    showMember("a", null);
    expect(shownMember("a")).toBeNull();
  });

  it("is one at a time: another workspace's takes its place", () => {
    showMember("a", "nam");
    showMember("b", "nam");
    expect([shownMember("a"), shownMember("b")]).toEqual([null, "nam"]);
  });

  it("is told to every place that shows it, once for each change", () => {
    const drawn: (string | null)[] = [];
    const Row = () => <p>{(drawn.push(useMemberShown("a")), null)}</p>;
    root = createRoot(document.createElement("div"));
    act(() => root!.render(<Row />));
    act(() => showMember("a", "nam"));
    act(() => showMember("a", "nam"));
    act(() => showMember("b", null));
    act(() => showMember("a", "pim"));
    act(() => showMember("a", null));
    expect(drawn).toEqual([null, "nam", "pim", null]);
  });
});
