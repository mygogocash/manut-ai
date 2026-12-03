// The stand-in agent (apps/desktop/scripts/standin-claude.sh) is of use in the owner's steps only if its ask waits on a person. Its own
// test (src-tauri/src/agent_chat/live.rs, `the_standin_agent_waits_on_its_ask_and_goes_on_only_when_it_is_answered`) holds the ask
// exactly as the app's adapter gives it to the page; here Kit's dial reads that ask, and at a project's default level it leaves it
// to the person, so the card shows and the agent waits.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KIT_LEVELS } from "@manut/member-grants";
import { dialVerdict, kitCard, resetKitAsks } from "../code/kitAsks";
import { resetKitProjects, setLevel, updateKitProjects } from "../code/project";
import type { EventOf } from "../lib/protocol";

const ROOT = "/w/scratch-standin";
const CHAT = "agent:standin";

/** The ask as the adapter gives it for the stand-in's recorded Write of note.txt in the chat's folder. */
const ask: EventOf<"approval.request"> = {
  event: "approval.request",
  bot: CHAT,
  request_id: "standin-ask-1234-1",
  title: "Allow Write to change note.txt?",
  command: "",
  cwd: ROOT,
  choices: ["deny", "once", "session"],
  tool: { cwd: ROOT, kind: "write", name: "Write", paths: [`${ROOT}/note.txt`] },
};
const ctx = { chat: CHAT, root: ROOT, home: "/w" };

beforeEach(() => {
  resetKitProjects();
  resetKitAsks();
});
afterEach(() => {
  resetKitProjects();
  resetKitAsks();
});

describe("the stand-in agent's ask", () => {
  it("is one the dial reads, and leaves to the person at a project's default level", () => {
    expect(kitCard(ask, ctx), "the dial can read it").not.toBeNull();
    expect(dialVerdict(ask, ctx)).toBe("ask");
  });

  it("is answered by the dial alone at some level, which is why the steps leave the project at its default", () => {
    const verdicts = KIT_LEVELS.map((level) => {
      updateKitProjects((p) => setLevel(p, ROOT, level));
      return dialVerdict(ask, ctx);
    });
    expect(verdicts).toContain("allow");
    // a project that was never set is back at the level where it waits
    resetKitProjects();
    expect(dialVerdict(ask, ctx)).toBe("ask");
  });
});
