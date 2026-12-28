import { afterEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { clearHomeFocus, MAX_KEPT_HOME_SHOPS, rememberHomeFocus, takeHomeFocus } from "./homeFocus";

afterEach(clearHomeFocus);

describe("what had the focus on Home (UX H01, #1150)", () => {
  it("is each workspace's own, and is given back once", () => {
    rememberHomeFocus("shop-a", "news-needs");
    rememberHomeFocus("shop-b", "home-see-all");
    expect(takeHomeFocus("shop-a")).toBe("news-needs");
    expect(takeHomeFocus("shop-a")).toBeNull();
    expect(takeHomeFocus("shop-b")).toBe("home-see-all");
  });

  it("goes when the person signs out", () => {
    rememberHomeFocus("shop-a", "news-needs");
    raiseDraftGen();
    announceDraftGen();
    expect(takeHomeFocus("shop-a")).toBeNull();
  });

  it("is kept for a named number of workspaces, the one remembered longest ago going first", () => {
    for (let i = 0; i < MAX_KEPT_HOME_SHOPS; i += 1) rememberHomeFocus(`shop-${i}`, `focus-${i}`);
    // one that is remembered again is no longer the oldest
    rememberHomeFocus("shop-0", "focus-again");
    rememberHomeFocus("one-more", "focus-last");
    expect(takeHomeFocus("shop-1")).toBeNull();
    expect([takeHomeFocus("shop-0"), takeHomeFocus("shop-2"), takeHomeFocus("one-more")]).toEqual(["focus-again", "focus-2", "focus-last"]);
  });
});
