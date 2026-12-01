import { expect, it, vi } from "vitest";
import type { MacRemote } from "@manut/machine-client";
import { MachineChatSheet } from "./MachineChat";

const state=vi.hoisted(()=>({host:"one",remotes:new Map<string,unknown>()}));
vi.mock("react",async(original)=>({...await original<typeof import("react")>(),useEffect:()=>{}}));
vi.mock("./client",()=>({useMachines:()=>({entries:[...state.remotes].map(([id,remote])=>({id,remote}))})}));
vi.mock("./chat",()=>({useOpenMachineChat:()=>({host:state.host,chat:"agent:same"}),closeMachineChat:()=>{}}));

it("switching machines with the same chat id gives React a fresh sheet and its own remote",()=>{
  const one={view:{phase:"paired",machine:{status:{name:"one"}}}}as unknown as MacRemote;
  const two={view:{phase:"paired",machine:{status:{name:"two"}}}}as unknown as MacRemote;
  state.remotes.set("one",one);state.remotes.set("two",two);
  state.host="one";const first=MachineChatSheet()!;
  state.host="two";const second=MachineChatSheet()!;
  // A different reconciliation key unmounts the first preview, erasing its raster and closing its machine's window.
  expect(first.key).toBe("one");expect(second.key).toBe("two");expect(first.key).not.toBe(second.key);
  expect(first.props.remote).toBe(one);expect(second.props.remote).toBe(two);
});
