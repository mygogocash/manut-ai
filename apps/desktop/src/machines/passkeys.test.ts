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
