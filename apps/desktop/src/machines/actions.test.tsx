import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { MachineChatView } from "./MachineChat";
import { summaryOf, threadMachines } from "./view";
import { clientFixture, DEVICE, OTHER, settle } from "./testkit/client";

it.each(["watch", "answer", "work"] as const)("offers and refuses desktop actions at %s, including direct calls below their level", async (level) => {
  const s = await clientFixture(level);
  try {
    const html = renderToString(<MachineChatView remote={s.remote} machine="Shop Mac" onClose={() => {}} />);
    expect(html.includes('data-testid="machine-allow"')).toBe(level !== "watch");
    expect(html.includes('data-testid="machine-answer"')).toBe(level !== "watch");
    expect(html.includes('data-testid="machine-send"')).toBe(level === "work");
    for (const id of ["machine-no", "machine-stop"]) expect(html).toContain(`data-testid="${id}"`);
    expect(html).not.toContain("<a ");
    expect(threadMachines(s.machines)).toHaveLength(level === "work" ? 1 : 0);
    expect(summaryOf(s.remote.hostId!, s.remote).canRevoke).toBe(true);
    s.sent.length = 0;
    await s.remote.refreshProjects();
    expect(s.sent.some((m) => m.t === "projects")).toBe(level === "work");
    await s.remote.picture("m1", 0);
    expect(s.sent.some((m) => m.t === "picture")).toBe(true);
    await s.remote.allowOnce("a1");
    await s.remote.answer("q1", "Friday");
    await s.remote.startThread({ project: "shop", agent: "claude", title: "Checks", message: "Run tests" });
    await s.remote.sendMessage("Next step");
    expect(s.sent.some((m) => m.t === "allow")).toBe(level !== "watch");
    expect(s.sent.some((m) => m.t === "reply" && !m.no)).toBe(level !== "watch");
    expect(s.sent.some((m) => m.t === "start")).toBe(level === "work");
    expect(s.sent.some((m) => m.t === "send")).toBe(level === "work");
    expect(s.keyring.signed.map((r) => r.reason)).toEqual(level === "watch" ? [] : expect.arrayContaining([expect.stringContaining("allow"), expect.stringContaining("answer")]));
    await s.remote.no("a1");
    await s.remote.stop();
    expect(s.sent.some((m) => m.t === "reply" && m.no === true)).toBe(true);
    expect(s.sent.some((m) => m.t === "stop")).toBe(true);
  } finally { s.machines.dispose(); }
});

it("a revoked channel keeps its local record visible until Forget and offers no chat action", async () => {
  const s = await clientFixture();
  try {
    s.link.onEnd?.({ why: "revoked" });
    expect(summaryOf(s.remote.hostId!, s.remote)).toMatchObject({ state: "forgotten", down: "revoked", canRevoke: false });
    expect(await s.backend.vault.list()).toHaveLength(1);
    const html = renderToString(<MachineChatView remote={s.remote} machine="Shop Mac" onClose={() => {}} />);
    for (const id of ["machine-allow", "machine-answer", "machine-send", "machine-no", "machine-stop"]) expect(html).not.toContain(`data-testid="${id}"`);
    expect(await s.remote.forget()).toBe(true);
    expect(await s.backend.vault.list()).toEqual([]);
  } finally { s.machines.dispose(); }
});

it("uses the shell's passkey for another-device Revoke, retries a closed sheet, and keeps the local pairing", async () => {
  const s = await clientFixture("watch");
  try {
    s.person(false);
    const revoking = s.remote.revoke(OTHER);
    await settle();
    expect(s.keyring.signed).toEqual([]);
    const html = renderToString(<MachineChatView remote={s.remote} machine="Shop Mac" onClose={() => {}} />);
    expect(html).toContain('data-testid="machine-op-confirm"');
    s.person(true);
    if (s.remote.view.phase === "paired") s.remote.view.operation.confirm!();
    expect(await revoking).toMatchObject({ t: "done" });
    expect(s.keyring.signed).toHaveLength(1);
    expect(s.keyring.signed[0]!.reason).toContain("remove a device");
    expect(await s.backend.vault.load(s.remote.hostId!)).not.toBeNull();
    const signed = s.keyring.signed.length;
    await s.remote.revoke(DEVICE);
    expect(s.keyring.signed).toHaveLength(signed);
    expect(await s.backend.vault.load(s.remote.hostId!)).not.toBeNull();
  } finally { s.machines.dispose(); }
});

it.each([false, true])("Forget removes the keychain record even when unreachable=%s; it tells a connected machine first", async (unreachable) => {
  const s = await clientFixture("watch");
  try {
    if (unreachable) s.machines.setOnline(false);
    s.sent.length = 0;
    expect(await s.remote.forget()).toBe(true);
    expect(s.sent.some((m) => m.t === "revoke" && m.device === DEVICE)).toBe(!unreachable);
    expect(await s.backend.vault.list()).toEqual([]);
    expect(s.machines.entries).toEqual([]);
    expect(s.keyring.signed).toEqual([]);
  } finally { s.machines.dispose(); }
});

it("withdraws controls on narrowing, disconnection and revocation", async () => {
  const s = await clientFixture();
  try {
    s.state.level = "watch";
    await s.remote.refreshProjects();
    let html = renderToString(<MachineChatView remote={s.remote} machine="Shop Mac" onClose={() => {}} />);
    expect(html).not.toContain('data-testid="machine-send"');
    s.machines.setOnline(false);
    html = renderToString(<MachineChatView remote={s.remote} machine="Shop Mac" onClose={() => {}} />);
    for (const id of ["machine-allow", "machine-answer", "machine-send", "machine-no", "machine-stop"]) expect(html).not.toContain(`data-testid="${id}"`);
    expect(html).toContain('data-testid="machine-chat-away"');
    s.sent.length = 0;
    await s.remote.allowOnce("a1");
    await s.remote.startThread({ project: "shop", agent: "claude", title: "T", message: "M" });
    expect(s.sent).toEqual([]);
  } finally { s.machines.dispose(); }
});

it.each(["allow", "answer"] as const)("does not send an %s proof if the level narrows while macOS's sheet is open", async (action) => {
  const s = await clientFixture("answer");
  try {
    let unlock!: () => void;
    const sign = s.keyring.signPasskey;
    s.keyring.signPasskey = async (request) => { await new Promise<void>((resolve) => { unlock = resolve; }); return sign(request); };
    if (action === "allow") await s.remote.allowOnce("a1");
    else await s.remote.answer("q1", "Friday");
    await vi.waitFor(() => expect(unlock).toBeTypeOf("function"));
    s.state.level = "watch";
    await s.remote.refreshProjects();
    unlock(); await settle();
    expect(s.sent.filter((m) => m.t === "allow" && m.answer || m.t === "reply" && m.passkey)).toEqual([]);
  } finally { s.machines.dispose(); }
});
