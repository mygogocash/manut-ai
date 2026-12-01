import { describe, expect, it, vi } from "vitest";
import { MachineSetting, MACHINE_CONSENT_VERSION, MACHINE_CONSENT_VERSION_WITHOUT_HELPER, type MachineStatus } from "./machine";

const OFF: MachineStatus = { on: false, loginItem: "notRegistered", keepAwake: { enabled: true, held: false }, hidden: false };
function fixture(start: MachineStatus = OFF) {
  let status = start;
  const shell = {
    read: vi.fn(async () => status),
    set: vi.fn(async (on: boolean, _consent?: number) => (status = { ...OFF, on, loginItem: on ? "requiresApproval" : "notRegistered" } as MachineStatus)),
  };
  return { shell, setting: new MachineSetting(shell) };
}

describe("Run as a machine consent", () => {
  it("loads only status, and opens the sheet before any setting or login item changes", async () => {
    const { setting, shell } = fixture();
    await setting.load();
    await setting.switch(true);
    expect(shell.set).not.toHaveBeenCalled();
    expect(setting.snapshot()).toMatchObject({ status: OFF, consenting: true, busy: false });
    expect(shell.read).toHaveBeenCalledTimes(1);
  });
  it("Cancel changes nothing, and an acceptance after cancellation cannot register", async () => {
    const { setting, shell } = fixture();
    await setting.load();
    await setting.switch(true);
    setting.cancel();
    await setting.accept();
    expect(setting.snapshot()).toMatchObject({ status: OFF, consenting: false });
    expect(shell.set).not.toHaveBeenCalled();
  });
  it("accepts once, reads back approval needed, and turns off through the shell's unregister path", async () => {
    const { setting, shell } = fixture();
    await setting.load();
    await setting.switch(true);
    await setting.accept();
    await setting.accept();
    // the terminal helper is off here, so the sheet shown is the one without its line
    expect(shell.set.mock.calls).toEqual([[true, MACHINE_CONSENT_VERSION_WITHOUT_HELPER]]);
    expect(setting.snapshot().status).toMatchObject({ on: true, loginItem: "requiresApproval" });
    await setting.switch(false);
    expect(shell.set.mock.calls).toEqual([[true, MACHINE_CONSENT_VERSION_WITHOUT_HELPER], [false, undefined]]);
    expect(setting.snapshot().status).toEqual(OFF);
    await setting.switch(true);
    expect(setting.snapshot().consenting).toBe(true);
    expect(shell.set).toHaveBeenCalledTimes(2);
  });
  it("says yes to the sheet the person was shown: version 2, with the helper's line, only while the helper's switch is on", async () => {
    // train 18: a yes given with the switch off is to the sheet without the line, so the shell asks again once the switch is on
    const helper = { state: "running", version: "0.1.1", sessions: 1, health: "healthy" } as const;
    for (const [enabled, version] of [[true, MACHINE_CONSENT_VERSION], [false, MACHINE_CONSENT_VERSION_WITHOUT_HELPER]] as const) {
      const { setting, shell } = fixture({ ...OFF, helper: { ...helper, enabled } });
      await setting.load();
      await setting.switch(true);
      await setting.accept();
      expect(shell.set.mock.calls).toEqual([[true, version]]);
    }
  });
  it("blocks duplicate changes and ignores a status read overtaken by acceptance", async () => {
    const { setting, shell } = fixture();
    await setting.load();
    let finishRead!: (s: MachineStatus) => void;
    shell.read.mockImplementationOnce(() => new Promise((r) => { finishRead = r; }));
    const loading = setting.load();
    let finishSet!: (s: MachineStatus) => void;
    shell.set.mockImplementationOnce(() => new Promise((r) => { finishSet = r; }));
    await setting.switch(true);
    const accepting = setting.accept();
    await setting.accept();
    await setting.switch(false);
    await setting.load();
    expect(shell.read).toHaveBeenCalledTimes(2);
    finishSet({ ...OFF, on: true, loginItem: "enabled" });
    await accepting;
    finishRead(OFF);
    await loading;
    expect(setting.snapshot()).toMatchObject({ status: { on: true }, busy: false });
    expect(shell.set).toHaveBeenCalledTimes(1);
  });
  it("reports a failure and re-reads status without retrying registration", async () => {
    const { setting, shell } = fixture();
    await setting.load();
    shell.set.mockRejectedValueOnce(new Error("stand-in failure"));
    await setting.switch(true);
    await setting.accept();
    expect(setting.snapshot()).toMatchObject({ status: OFF, busy: false, failed: true });
    expect(shell.set).toHaveBeenCalledTimes(1);
    expect(shell.read).toHaveBeenCalledTimes(2);
  });
  it("shows status as unknown when both a change and its read-back fail", async () => {
    const { setting, shell } = fixture();
    await setting.load();
    shell.set.mockRejectedValueOnce(new Error("stand-in write failure"));
    shell.read.mockRejectedValueOnce(new Error("stand-in read failure"));
    await setting.switch(true);
    await setting.accept();
    expect(setting.snapshot()).toMatchObject({ status: null, busy: false, failed: true });
    expect(shell.set).toHaveBeenCalledTimes(1);
  });
});
