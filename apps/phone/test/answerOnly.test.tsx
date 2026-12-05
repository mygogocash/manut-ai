// The app's floor under every session (src/answerOnly.ts, docs/ios-design.md question 6): Watch and Answer only. A request
// above Answer is refused here with the Mac's own words and never sent; the level the Mac reports reads as Answer at
// most, in answers and in events, so the pages show no control the app would refuse.
import type { MacLink, Message } from "@manut/machine-client";
import { DEFAULT_GRANT, REQUEST_TABLE, covers, ruleFor } from "@manut/remote-channel";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MacTab } from "../../web/src/app/mac/MacTab";
import { practiceBackend } from "../../web/src/app/mac/practice";
import { en as s } from "../../web/src/app/strings";
import { PHONE_MOST, answerOnly, answerOnlyLink, capGrant, phoneMay } from "../src/answerOnly";

const ME = "0F8FAD5B-D9CB-469F-A165-70867728950E";
const OTHER = "7C9E6679-7425-40DE-944B-E07FC1F90AE7";
const WORK_ALL = { level: "work", terminal: true, manage: true } as const;

/** A session that records what reaches the Mac and answers each request with `answer`. */
function fakeLink(answer: (message: Message) => Message | null = () => ({ t: "done" })) {
  const sent: Message[] = [];
  const link: MacLink = {
    road: "relay",
    request: async (message) => {
      sent.push(message);
      return answer(message);
    },
    close: () => undefined,
    onEvent: null,
    onEnd: null,
    onRoad: null,
  };
  return { link, sent };
}

describe("the app's floor: Watch and Answer", () => {
  it("is the grant a new pairing gets, Answer with neither Terminal nor Manage", () => {
    expect(PHONE_MOST).toEqual(DEFAULT_GRANT);
    expect(PHONE_MOST).toEqual({ level: "answer", terminal: false, manage: false });
  });

  it("refuses every request above Answer here, with the Mac's words for it, and sends none of them", async () => {
    const { link, sent } = fakeLink();
    const capped = answerOnlyLink(link, ME);
    const above = [...REQUEST_TABLE.keys()].filter((name) => !covers(PHONE_MOST, ruleFor(name, {})!));
    // The table's own requests that need Work: starting, sending, the terminal, the views, moves, updates, pairing others.
    expect(above).toEqual(expect.arrayContaining(["start", "send", "term_open", "update", "pair_code", "pair_allow"]));
    for (const name of above) expect(await capped.request({ t: name, device: OTHER })).toEqual({ t: "refused", reason: "level" });
    // A name the table does not know is never sent either.
    expect(await capped.request({ t: "sim_erase" })).toEqual({ t: "refused", reason: "level" });
    expect(sent).toEqual([]);
  });

  it("sends what Answer covers, and a request about this phone's own record by the table's rule for one's own", async () => {
    const { link, sent } = fakeLink();
    const capped = answerOnlyLink(link, ME);
    for (const message of [{ t: "list" }, { t: "open", chat: "c1" }, { t: "allow", id: "a1" }, { t: "revoke", device: ME }, { t: "revoke", device: OTHER }]) {
      expect(await capped.request(message)).toEqual({ t: "done" });
    }
    expect(phoneMay({ t: "set_level", device: ME, grant: { level: "watch", terminal: false, manage: false } }, ME)).toBe(true);
    expect(phoneMay({ t: "set_level", device: OTHER, grant: { level: "watch", terminal: false, manage: false } }, ME)).toBe(false);
    expect(sent.map((m) => m.t)).toEqual(["list", "open", "allow", "revoke", "revoke"]);
  });

  it("reads the level the Mac reports as Answer at most, in its answers and its events", async () => {
    const status = (grant: unknown): Message => ({ t: "status", grant, name: "Mac" });
    const { link } = fakeLink(() => status(WORK_ALL));
    const capped = answerOnlyLink(link, ME);
    expect(await capped.request({ t: "status" })).toEqual(status(PHONE_MOST));
    const heard: Message[] = [];
    capped.onEvent = (m) => heard.push(m);
    link.onEvent?.(status(WORK_ALL));
    link.onEvent?.(status({ level: "watch", terminal: false, manage: false }));
    link.onEvent?.({ t: "event", chat: "c1" });
    expect(heard).toEqual([status(PHONE_MOST), status({ level: "watch", terminal: false, manage: false }), { t: "event", chat: "c1" }]);
    expect(capGrant({ level: "watch", terminal: false, manage: false })).toEqual({ level: "watch", terminal: false, manage: false });
  });

  it("passes the session's end and road through", () => {
    const { link } = fakeLink();
    const capped = answerOnlyLink(link, ME);
    const ends: unknown[] = [];
    const roads: unknown[] = [];
    capped.onEnd = (end) => ends.push(end);
    capped.onRoad = (road) => roads.push(road);
    link.onEnd?.({ why: "revoked" });
    link.onRoad?.(null);
    expect(ends).toEqual([{ why: "revoked" }]);
    expect(roads).toEqual([null]);
    expect(capped.road).toBe("relay");
  });

  it("shows no Work control on a Mac that gives Work, where the pages without the floor would", async () => {
    const quick = { set: (run: () => void) => setTimeout(run, 0), clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };
    const plain = practiceBackend({ paired: true, grant: { level: "work", terminal: false, manage: false }, timers: quick });
    const first = render(<MacTab s={s} backend={plain} practice={plain} />);
    expect(await screen.findByRole("button", { name: s.mac.newThread })).toBeTruthy();
    first.unmount();

    const pretend = practiceBackend({ paired: true, grant: { level: "work", terminal: false, manage: false }, timers: quick });
    render(<MacTab s={s} backend={answerOnly(pretend)} practice={pretend} />);
    expect(await screen.findByRole("button", { name: /October launch plan/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: s.mac.newThread })).toBeNull();
  });
});
