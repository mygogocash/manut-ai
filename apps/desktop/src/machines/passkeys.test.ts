import { expect, it } from "vitest";
import { reasonFor, shellPasskeys } from "./passkeys";
import { clientFixture, HOST, ORIGIN } from "./testkit/client";

it.each(["view_open","view_input"]as const)("the native sheet names the exact preview action for %s",async(purpose)=>{
  const s=await clientFixture();
  try{
    const record=(await s.backend.vault.load(HOST))!;
    const passkeys=shellPasskeys(s.keyring,{origin:ORIGIN,available:true,nameOf:()=>"Shop Mac"});
    await passkeys.get({rpId:record.rpId,credentialId:record.credentialId,challenge:new Uint8Array(32),purpose});
    const expected=purpose==="view_open"?"view a preview on Shop Mac":"control a preview on Shop Mac";
    expect(reasonFor(purpose,"Shop Mac")).toBe(expected);expect(s.keyring.signed.at(-1)?.reason).toBe(expected);
    expect(reasonFor(purpose,"")).toContain("a machine");
  }finally{s.machines.dispose();}
});
