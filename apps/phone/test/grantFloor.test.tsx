// The app's floor under every session (src/grantFloor.ts; item 342, Gate G4): Work at most, never Terminal or Manage, and
// never what stays on the machine. A request above the floor is refused here with the Mac's own words and never sent; the
// level the Mac reports reads as the floor at most, in answers and in events, so the pages show no control the app would
// refuse. Below the floor the Mac stays the authority: a Mac that gives Watch or Answer gets those, and its refusals are
// what the page shows.
import type { MacLink, Message } from "@manut/machine-client";
import { REQUEST_TABLE, STAYS_ON_MACHINE, covers, ruleFor, type Grant } from "@manut/remote-channel";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MacTab } from "../../web/src/app/mac/MacTab";
import { practiceBackend } from "../../web/src/app/mac/practice";
import { en as s } from "../../web/src/app/strings";
import { PHONE_MOST, capGrant, grantFloor, grantFloorLink, phoneMay } from "../src/grantFloor";

const ME = "0F8FAD5B-D9CB-469F-A165-70867728950E";
const OTHER = "7C9E6679-7425-40DE-944B-E07FC1F90AE7";
const WATCH: Grant = { level: "watch", terminal: false, manage: false };
const ANSWER: Grant = { level: "answer", terminal: false, manage: false };
const WORK: Grant = { level: "work", terminal: false, manage: false };
const WORK_ALL: Grant = { level: "work", terminal: true, manage: true };
const quick = { set: (run: () => void) => setTimeout(run, 0), clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };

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

describe("the app's floor: Work, never Terminal or Manage", () => {
  it("is Work with neither Terminal nor Manage", () => {
    expect(PHONE_MOST).toEqual(WORK);
  });

  it("refuses every request that needs Terminal or Manage here, with the Mac's words for it, and sends none of them", async () => {
    const { link, sent } = fakeLink();
    const capped = grantFloorLink(link, ME);
    const above = [...REQUEST_TABLE.keys()].filter((name) => !covers(PHONE_MOST, ruleFor(name, {})!));
    // The table's requests past the floor: the terminal, opening an editor on the machine (it needs Terminal), saving a file, updates, the masked report, pairing others and
    // changing another device's level, and changing what the machine is for (item 278g, which needs Manage).
    expect(above.toSorted()).toEqual(
      ["editor_open", "file_save", "pair_allow", "pair_code", "report", "set_level", "set_role", "term_close", "term_input", "term_open", "term_resize", "update"].toSorted(),
    );
    for (const name of above) expect(await capped.request({ t: name, device: OTHER })).toEqual({ t: "refused", reason: "level" });
    expect(sent).toEqual([]);
  });

  it("never sends what stays on the machine, nor a name the table does not know", async () => {
    const { link, sent } = fakeLink();
    const capped = grantFloorLink(link, ME);
    for (const name of [...STAYS_ON_MACHINE, "unheard_of"]) {
      expect(phoneMay({ t: name }, ME)).toBe(false);
      expect(await capped.request({ t: name })).toEqual({ t: "refused", reason: "level" });
    }
    expect(sent).toEqual([]);
  });

  it("sends Work's requests (starting a chat, sending to one) and a request about this phone's own record by the rule for one's own", async () => {
    const { link, sent } = fakeLink();
    const capped = grantFloorLink(link, ME);
    const messages = [
      { t: "list" },
      { t: "open", chat: "c1" },
      { t: "allow", id: "a1" },
      { t: "projects" },
      { t: "start", project: "p1", text: "hi" },
      { t: "send", chat: "agent:c1", text: "hi" },
      { t: "revoke", device: ME },
      { t: "revoke", device: OTHER },
    ];
    for (const message of messages) expect(await capped.request(message)).toEqual({ t: "done" });
    expect(phoneMay({ t: "set_level", device: ME, grant: WATCH }, ME)).toBe(true);
    expect(phoneMay({ t: "set_level", device: OTHER, grant: WATCH }, ME)).toBe(false);
    expect(sent.map((m) => m.t)).toEqual(messages.map((m) => m.t));
  });

  it("holds each grant level the Mac gives as the Mac gave it, up to Work, and drops Terminal and Manage", () => {
    expect(capGrant(WATCH)).toEqual(WATCH);
    expect(capGrant(ANSWER)).toEqual(ANSWER);
    expect(capGrant(WORK)).toEqual(WORK);
    expect(capGrant({ level: "work", terminal: true, manage: false })).toEqual(WORK);
    expect(capGrant({ level: "work", terminal: false, manage: true })).toEqual(WORK);
    expect(capGrant(WORK_ALL)).toEqual(WORK);
    // A grant this build cannot read holds nothing more than looking.
    expect(capGrant({ level: "root", terminal: false, manage: false } as unknown as Grant)).toEqual(WATCH);
  });

  it("reads the level the Mac reports as the floor at most, in its answers and its events", async () => {
    const status = (grant: unknown): Message => ({ t: "status", grant, name: "Mac" });
    const { link } = fakeLink(() => status(WORK_ALL));
    const capped = grantFloorLink(link, ME);
    expect(await capped.request({ t: "status" })).toEqual(status(WORK));
    const heard: Message[] = [];
    capped.onEvent = (m) => heard.push(m);
    link.onEvent?.(status(WORK_ALL));
    link.onEvent?.(status(ANSWER));
    link.onEvent?.({ t: "event", chat: "c1" });
    expect(heard).toEqual([status(WORK), status(ANSWER), { t: "event", chat: "c1" }]);
  });

  it("holds a status whose grant this build cannot read as Watch, so a Work grant read before it does not stay standing", async () => {
    const status = (grant: unknown): Message => ({ t: "status", grant, name: "Mac" });
    const { link } = fakeLink();
    const capped = grantFloorLink(link, ME);
    const heard: Message[] = [];
    capped.onEvent = (m) => heard.push(m);
    link.onEvent?.(status(WORK));
    link.onEvent?.(status({ level: "root", terminal: true, manage: true }));
    link.onEvent?.(status("nonsense"));
    expect(heard).toEqual([status(WORK), status(WATCH), status(WATCH)]);
    // A status with no grant at all says nothing about the level, and passes as it is.
    link.onEvent?.({ t: "status", name: "Mac" });
    expect(heard.at(-1)).toEqual({ t: "status", name: "Mac" });
  });

  it("passes the Mac's own refusal of a Work request back as it came, once, and sends it no other way", async () => {
    // A Mac that gave this phone Answer refuses a send for its level; one asking for a passkey the phone cannot give
    // refuses for that. Either way the page gets the Mac's answer, and the floor sent the request exactly once.
    for (const reason of ["level", "no_verification"]) {
      const { link, sent } = fakeLink(() => ({ t: "refused", reason }));
      const capped = grantFloorLink(link, ME);
      expect(await capped.request({ t: "send", chat: "agent:c1", text: "hi" })).toEqual({ t: "refused", reason });
      expect(sent).toEqual([{ t: "send", chat: "agent:c1", text: "hi" }]);
    }
  });

  it("passes the session's end and road through", () => {
    const { link } = fakeLink();
    const capped = grantFloorLink(link, ME);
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
});

describe("the pages under the floor, at each grant the Mac gives", () => {
  it("offers New chat where the Mac gives Work, even one that also gives Terminal and Manage", async () => {
    const pretend = practiceBackend({ paired: true, grant: WORK_ALL, timers: quick });
    render(<MacTab s={s} backend={grantFloor(pretend)} practice={pretend} />);
    expect(await screen.findByRole("button", { name: s.mac.newThread })).toBeTruthy();
  });

  for (const grant of [WATCH, ANSWER]) {
    it(`offers no New chat where the Mac gives ${grant.level}: the Mac stays the authority below the floor`, async () => {
      const pretend = practiceBackend({ paired: true, grant, timers: quick });
      render(<MacTab s={s} backend={grantFloor(pretend)} practice={pretend} />);
      expect(await screen.findByRole("button", { name: /December client update/ })).toBeTruthy();
      expect(screen.queryByRole("button", { name: s.mac.newThread })).toBeNull();
    });
  }
});
