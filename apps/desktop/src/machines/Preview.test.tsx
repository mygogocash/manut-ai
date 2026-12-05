import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { MachinePreview, type MacRemote } from "@manut/machine-client";
import { MachinePreviewPanel, PreviewScreen } from "./Preview";
const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0, effects: [] as (() => unknown)[] }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useCallback: (run: () => unknown) => run,
  useEffect: (run: () => unknown) => { hooks.effects.push(run); },
  useRef: (initial: unknown) => { const index=hooks.index++; hooks.values[index] ??= {current:initial}; return hooks.values[index]; },
  useState: (initial: unknown) => { const index=hooks.index++; if (!(index in hooks.values)) hooks.values[index]=initial;
    return [hooks.values[index],(next:unknown)=>{hooks.values[index]=typeof next==="function"?next(hooks.values[index]):next;}]; },
}));
type Element=ReactElement<Record<string,any>>;
function elements(node:ReactNode):Element[]{
  if(Array.isArray(node))return node.flatMap(elements);
  if(!isValidElement<Record<string,any>>(node))return [];
  return [node,...elements(node.props.children)];
}
function draw(remote:MacRemote){hooks.index=0;hooks.effects=[];return elements(<>{MachinePreviewPanel({remote})}</>);}
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
beforeEach(()=>{hooks.values=[];hooks.index=0;hooks.effects=[];});
function stand(open:()=>Promise<MachinePreview|null>=async()=>null){
  const state={allowed:true,busy:false};const openPreview=vi.fn(open);
  const remote={may:()=>state.allowed,get view(){return {phase:"paired",operation:{busy:state.busy,confirm:null}};},openPreview}as unknown as MacRemote;
  return {state,remote,openPreview};
}
it("offers View preview only with the machine's Work grant",()=>{
  const s=stand();s.state.allowed=false;expect(draw(s.remote).filter((n)=>n.type==="section")).toEqual([]);
  s.state.allowed=true;const nodes=draw(s.remote);
  expect(nodes.find((n)=>n.type==="input")?.props.type).toBe("number");
  expect(nodes.find((n)=>n.type==="button")?.props.children).toBe("View preview");
});
it("uses the entered port, disables a busy request and reports a refused opening",async()=>{
  const s=stand();let nodes=draw(s.remote);nodes.find((n)=>n.type==="input")!.props.onChange({target:{value:"5173"}});
  nodes=draw(s.remote);nodes.find((n)=>n.type==="form")!.props.onSubmit({preventDefault(){}});await flush();
  expect(s.openPreview).toHaveBeenCalledWith(5173);nodes=draw(s.remote);
  expect(nodes.find((n)=>n.props.role==="alert")?.props.children).toContain("could not open");
  s.state.busy=true;expect(draw(s.remote).find((n)=>n.type==="button")?.props.disabled).toBe(true);
});
it("hands the opened preview to its raster screen",async()=>{
  const preview=new MachinePreview("0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f",async()=>({t:"done"}));
  const s=stand(async()=>preview);const nodes=draw(s.remote);nodes.find((n)=>n.type==="form")!.props.onSubmit({preventDefault(){}});await flush();
  expect(draw(s.remote).find((n)=>n.type===PreviewScreen)?.props.preview).toBe(preview);
});
it("closes a preview answered after its card left",async()=>{
  let answer!:(p:MachinePreview)=>void;const s=stand(()=>new Promise((r)=>{answer=r;}));
  const nodes=draw(s.remote);const cleanup=hooks.effects[0]!()as()=>void;
  nodes.find((n)=>n.type==="form")!.props.onSubmit({preventDefault(){}});cleanup();
  const preview=new MachinePreview("0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f",async()=>({t:"done"}));answer(preview);await flush();expect(preview.closed).toBe(true);
});
it("shows pictures only, with no Take control or typing, for a screen that takes no input (an iPhone simulator, item 277)",()=>{
  const preview=new MachinePreview("0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f",async()=>({t:"done"}));
  hooks.index=0;hooks.effects=[];
  const nodes=elements(<>{PreviewScreen({preview,close(){},controls:false,closeLabel:"Close screen"})}</>);
  expect(nodes.some((n)=>n.props["data-testid"]==="machine-preview-take")).toBe(false);
  expect(nodes.some((n)=>n.type==="input")).toBe(false);
  expect(nodes.find((n)=>n.props["data-testid"]==="machine-preview-close")?.props.children).toBe("Close screen");
});
it("refuses a typing the screen cannot take before anything is sent",()=>{
  const preview=new MachinePreview("0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f",async()=>({t:"done"}));
  const text=vi.spyOn(preview,"text");
  hooks.index=0;hooks.effects=[];
  const typable=(s:string)=>/^[ -~]+$/.test(s)?null:"Only English letters can be typed.";
  let nodes=elements(<>{PreviewScreen({preview,close(){},typable})}</>);
  nodes.find((n)=>n.type==="input")!.props.onChange({target:{value:"สวัสดี"}});
  hooks.index=0;hooks.effects=[];
  nodes=elements(<>{PreviewScreen({preview,close(){},typable})}</>);
  expect(nodes.find((n)=>n.props.role==="alert")?.props.children).toContain("English");
  expect(nodes.find((n)=>n.props["data-testid"]==="machine-preview-send")?.props.disabled).toBe(true);
  nodes.find((n)=>n.type==="form")!.props.onSubmit({preventDefault(){}});
  expect(text).not.toHaveBeenCalled();
});
