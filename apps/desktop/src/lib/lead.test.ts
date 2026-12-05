// Who is Manut, by id, and what a person reads where an id has to stand for a name (item 320). The id stays `buddy` on the wire and in
// storage until item 320b, so every place that prints a member by id goes through here and a person reads Manut.
import { describe, expect, it } from "vitest";
import { BUDDY, memberName, shownId, unlistedName } from "./lead";

const LISTED = [
  { name: "buddy", display_name: "Manut" },
  { name: "nam", display_name: "Nam" },
];

describe("what a person reads for a member", () => {
  it("is the team list's display name where the list holds the member, the lead renamed by the owner included", () => {
    expect(memberName(LISTED, "buddy")).toBe("Manut");
    expect(memberName(LISTED, "nam")).toBe("Nam");
    expect(memberName([{ name: "buddy", display_name: "Mali" }], "buddy")).toBe("Mali");
  });

  it("is Manut, never the identifier, for the lead where the list does not hold it (before it has loaded, or with no cache)", () => {
    expect(BUDDY).toBe("buddy");
    expect(memberName([], BUDDY)).toBe("Manut");
    expect(memberName([{ name: "nam", display_name: "Nam" }], BUDDY)).toBe("Manut");
    expect(unlistedName(BUDDY)).toBe("Manut");
  });

  it("is the id itself for any other member the list does not hold, since `nam` and `kit` are words already", () => {
    expect(memberName(LISTED, "kit")).toBe("kit");
    expect(unlistedName("nam")).toBe("nam");
    // a chat key is not a member: it is left as it is, for the caller that knows its route to name it
    expect(unlistedName("agent:s1")).toBe("agent:s1");
    expect(unlistedName("fold:buddy:f1")).toBe("fold:buddy:f1");
  });
});

describe("a member's id as a person reads it", () => {
  it("reads Manut's as manut, and leaves every other member's as it is", () => {
    expect(shownId(BUDDY)).toBe("manut");
    expect(shownId("nam")).toBe("nam");
    expect(shownId("omh-tui")).toBe("omh-tui");
  });
});
