import { expect, it } from "vitest";
import { shellPasskeys } from "./passkeys";
import { clientFixture, HOST, ORIGIN } from "./testkit/client";

// The words go through the sheet itself (`reasonFor` is the module's own, since item 179 took its export away).
it.each(["view_open","view_input"]as const)("the native sheet names the exact preview action for %s",async(purpose)=>{
  const s=await clientFixture();
  try{
    const record=(await s.backend.vault.load(HOST))!;
    const ask=(name:string)=>shellPasskeys(s.keyring,{origin:ORIGIN,available:true,nameOf:()=>name}).get({rpId:record.rpId,credentialId:record.credentialId,challenge:new Uint8Array(32),purpose});
    await ask("Shop Mac");
    expect(s.keyring.signed.at(-1)?.reason).toBe(purpose==="view_open"?"view a preview on Shop Mac":"control a preview on Shop Mac");
    // A machine with no name yet is still named, in words.
    await ask("");
    expect(s.keyring.signed.at(-1)?.reason).toContain("a machine");
  }finally{s.machines.dispose();}
});

// Item 278g: a role changed from afar is asked for with a passkey each time, and the sheet names the new role, which the machine's challenge binds.
it("the native sheet names the new role for set_role", async () => {
  const s = await clientFixture();
  try {
    const record = (await s.backend.vault.load(HOST))!;
    const ask = (role?: import("@manut/machine-client").PasskeyRole) => shellPasskeys(s.keyring, { origin: ORIGIN, available: true, nameOf: () => "Studio Mac" })
      .get({ rpId: record.rpId, credentialId: record.credentialId, challenge: new Uint8Array(32), purpose: "set_role", ...(role ? { role } : {}) });
    const said = async (role?: import("@manut/machine-client").PasskeyRole) => { await ask(role); return s.keyring.signed.at(-1)?.reason; };
    expect(await said({ kind: "projects", names: ["Shop website", "Till"] })).toBe("keep Studio Mac for new work in Shop website, Till only");
    expect(await said({ kind: "named" })).toBe("keep Studio Mac for new work only when it is picked by name");
    expect(await said({ kind: "any" })).toBe("let Studio Mac take new work from afar in any project");
    expect(await said({ kind: "projects", names: [] })).toBe("stop Studio Mac taking new work from afar in any project");
    // Without the role's words the sheet still says what is being changed.
    expect(await said()).toBe("change what Studio Mac is for");
  } finally { s.machines.dispose(); }
});
