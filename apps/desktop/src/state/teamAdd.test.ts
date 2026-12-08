// An add whose reply did not come (teamAdd.ts; item 327, "Add a member"): the team is read again before the add is called refused, where
// the refusal leaves the member's place open, and a member the read lists is one the add made (CodeRabbit, 5 Dec 2026).
import { describe, expect, it, vi } from "vitest";
import type { TeamState } from "../runtime/mission";
import { AddRaced, AddSuperseded, AddUnsure, settledAdd, settledAddWithId } from "./teamAdd";

const team = (members: string[]): TeamState => ({ paused: false, since: null, members, routines: 0, running: [], holds: "team", templates: [] });
const refusal = (code: string, message = "No reply from the API. Checking whether it changed.") => Object.assign(new Error(message), { code });

describe("an add that was refused", () => {
  it.each(["internal", "refused", "owner_only", "offline", "signed_out", "approval_required"])("says %s as it is, with no read: the code says nothing was made", async (code) => {
    const reread = vi.fn(async () => team(["nam"]));
    const said = refusal(code);
    await expect(settledAdd("nam", said, reread)).rejects.toBe(said);
    expect(reread).not.toHaveBeenCalled();
  });

  it("says a refusal with no code as it is, with no read", async () => {
    const reread = vi.fn(async () => team(["nam"]));
    const said = new Error("boom");
    await expect(settledAdd("nam", said, reread)).rejects.toBe(said);
    await expect(settledAdd("nam", "plain text", reread)).rejects.toBe("plain text");
    await expect(settledAdd("nam", null, reread)).rejects.toBeNull();
    expect(reread).not.toHaveBeenCalled();
  });
});

describe("an add that got no reply", () => {
  it("is an add that went through when the team, read again, lists the member: the team as it now is is the answer", async () => {
    const now = team(["pim", "nam"]);
    const reread = vi.fn(async () => now);
    await expect(settledAdd("nam", refusal("unavailable"), reread)).resolves.toBe(now);
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it("is the refusal itself when the team, read again, does not list the member: nothing was made", async () => {
    const said = refusal("unavailable");
    await expect(settledAdd("nam", said, async () => team(["pim"]))).rejects.toBe(said);
  });

  it("is checked the same way when the connection closed while the add was out: the runtime may have taken it (CodeRabbit, 5 Dec 2026)", async () => {
    const now = team(["nam"]);
    await expect(settledAdd("nam", refusal("disconnected", "bridge connection closed"), async () => now)).resolves.toBe(now);
    // with the connection still down the read fails too, and the add is not known, not "nothing was created"
    const out = settledAdd("nam", refusal("disconnected", "bridge connection closed"), async () => {
      throw refusal("disconnected", "bridge is not connected");
    });
    await expect(out).rejects.toBeInstanceOf(AddUnsure);
  });

  it("is not known when the team cannot be read either, and says so in the add's own words", async () => {
    const out = settledAdd("nam", refusal("unavailable", "No reply from the API."), async () => {
      throw refusal("unavailable");
    });
    await expect(out).rejects.toBeInstanceOf(AddUnsure);
    await expect(out).rejects.toMatchObject({ name: "AddUnsure", message: "No reply from the API." });
  });
});

describe("an add of a member that is there already", () => {
  it.each(["already_on", "not_found"])("is an add that went through when %s and the team lists the member: an earlier try or another device made it", async (code) => {
    const now = team(["nam"]);
    await expect(settledAdd("nam", refusal(code, "This member is already on the team."), async () => now)).resolves.toBe(now);
  });

  it.each(["already_on", "not_found"])("is the refusal itself when %s and the team does not list the member: there is no such member to add", async (code) => {
    const said = refusal(code);
    await expect(settledAdd("nam", said, async () => team([]))).rejects.toBe(said);
  });
});

describe("AddUnsure", () => {
  it("is an Error with the add's message, or none when the refusal had none", () => {
    expect(new AddUnsure({ message: "gone" })).toBeInstanceOf(Error);
    expect(new AddUnsure({ message: "gone" }).message).toBe("gone");
    expect(new AddUnsure(null).message).toBe("");
    expect(new AddUnsure({ message: 3 }).message).toBe("");
  });
});

describe("settledAddWithId (item 327b idempotent addId)", () => {
  it("throws AddRaced with fresh team state when already_on proves another device added the member first", async () => {
    const latest = team(["nam"]);
    const retry = vi.fn();
    const reread = vi.fn(async () => latest);
    const err = await settledAddWithId("nam", refusal("already_on", "Already on team"), retry, reread).catch((e) => e);
    expect(err).toBeInstanceOf(AddRaced);
    expect((err as AddRaced).team).toBe(latest);
    expect(retry).not.toHaveBeenCalled();
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it("rethrows the refusal instead of AddRaced when already_on rereads a team without the member", async () => {
    const said = refusal("already_on", "Already on team");
    const retry = vi.fn();
    const reread = vi.fn(async () => team(["pim"]));
    await expect(settledAddWithId("nam", said, retry, reread)).rejects.toBe(said);
    expect(retry).not.toHaveBeenCalled();
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it("retries once on lost reply (unavailable/disconnected) and succeeds when replay confirms our addId", async () => {
    const now = team(["nam"]);
    const retry = vi.fn(async () => ({ ...now, alreadyAddedByThisRequest: true }));
    const reread = vi.fn();
    await expect(settledAddWithId("nam", refusal("unavailable"), retry, reread)).resolves.toMatchObject({
      members: ["nam"],
      alreadyAddedByThisRequest: true,
    });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reread).not.toHaveBeenCalled();
  });

  it("throws AddRaced when the lost-reply retry gets already_on (another device won during the drop)", async () => {
    const latest = team(["nam"]);
    const retry = vi.fn(async () => {
      throw refusal("already_on", "Already on");
    });
    const reread = vi.fn(async () => latest);
    const err = await settledAddWithId("nam", refusal("disconnected"), retry, reread).catch((e) => e);
    expect(err).toBeInstanceOf(AddRaced);
    expect((err as AddRaced).team).toBe(latest);
  });

  it("throws AddSuperseded on already_decided (directly or on lost-reply retry) when a retained addId was removed after commit", async () => {
    const decidedErr = refusal("already_decided", "Already decided");
    const retry = vi.fn(async () => {
      throw decidedErr;
    });
    const reread = vi.fn();
    const fromRetry = await settledAddWithId("nam", refusal("unavailable", "Dropped"), retry, reread).catch((e) => e);
    expect(fromRetry).toBeInstanceOf(AddSuperseded);
    expect((fromRetry as AddSuperseded).message).toBe("Already decided");
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reread).not.toHaveBeenCalled();

    const fromInitial = await settledAddWithId("nam", decidedErr, retry, reread).catch((e) => e);
    expect(fromInitial).toBeInstanceOf(AddSuperseded);
    expect((fromInitial as AddSuperseded).message).toBe("Already decided");
  });

  it("throws AddUnsure when the lost-reply retry fails with any non-already_on error including signed_out", async () => {
    const retryUnavailable = vi.fn(async () => {
      throw refusal("unavailable", "Still down");
    });
    const reread = vi.fn();
    await expect(settledAddWithId("nam", refusal("unavailable", "Dropped"), retryUnavailable, reread)).rejects.toBeInstanceOf(AddUnsure);
    const retrySignedOut = vi.fn(async () => {
      throw refusal("signed_out", "Signed out");
    });
    await expect(settledAddWithId("nam", refusal("disconnected", "Bridge dropped"), retrySignedOut, reread)).rejects.toBeInstanceOf(AddUnsure);
    expect(reread).not.toHaveBeenCalled();
  });
});
