import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { MachinePreview, type MacRemote } from "@manut/machine-client";
import { MachinePreviewPanel, PreviewScreen } from "../src/app/mac/Preview";
import { en } from "../src/app/strings";
const m = en.mac;
const ID = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
let urls: string[], revoked: string[];
beforeEach(() => {
  urls = []; revoked = [];
  vi.stubGlobal("URL", class extends URL {
    static override createObjectURL() { const url = `blob:preview-${urls.length}`; urls.push(url); return url; }
    static override revokeObjectURL(url: string) { revoked.push(url); }
  });
  vi.stubGlobal("PointerEvent", class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, args: PointerEventInit = {}) { super(type,args); this.pointerId = args.pointerId ?? 0; }
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
function setup() {
  const sent: { name: string; fields: Record<string, unknown> }[] = [];
  const preview = new MachinePreview(ID, async (name,fields) => { sent.push({name,fields}); return { t: "done" }; });
  const next = vi.spyOn(preview,"nextPicture").mockResolvedValue(new Blob(["picture"],{type:"image/png"}));
  const close = vi.fn(); render(<PreviewScreen m={m} preview={preview} close={close} />);
  return { preview, sent, next, close };
}
it("shows only images, releases each object URL, and polls only once a second after completion", async () => {
  vi.useFakeTimers(); const s = setup();
  await act(async () => {}); expect(s.next).toHaveBeenCalledTimes(1); expect(screen.getByRole("img").getAttribute("src")).toBe("blob:preview-0");
  expect(document.querySelector("iframe,object,embed,canvas")).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(999); }); expect(s.next).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); }); expect(s.next).toHaveBeenCalledTimes(2); expect(revoked).toEqual(["blob:preview-0"]);
  await act(async()=>{cleanup();}); expect(revoked).toEqual(["blob:preview-0","blob:preview-1"]); expect(s.preview.closed).toBe(true);
  await vi.advanceTimersByTimeAsync(5000); expect(s.next).toHaveBeenCalledTimes(2);
});
it("a second pointer can click and send typing while the first holds control; release drops later input", async () => {
  const s = setup(); const image = await screen.findByRole("img");
  Object.defineProperty(image,"getBoundingClientRect",{value:()=>({left:10,top:20,width:200,height:100})});
  fireEvent.click(image,{clientX:110,clientY:70}); expect(s.sent).toEqual([]);
  const take = screen.getByRole("button",{name:m.preview.take});
  fireEvent.pointerDown(take,{pointerId:1}); await waitFor(()=>expect(take.getAttribute("aria-pressed")).toBe("true"));
  fireEvent.blur(take); fireEvent.pointerUp(window,{pointerId:2}); fireEvent.click(image,{clientX:110,clientY:70});
  await waitFor(()=>expect(s.sent.some((v)=>(v.fields.action as {kind:string}).kind==="click")).toBe(true));
  expect(s.sent.find((v)=>(v.fields.action as {kind:string}).kind==="click")?.fields.action).toEqual({kind:"click",x:0.5,y:0.5});
  fireEvent.change(screen.getByLabelText(m.preview.text),{target:{value:"hello"}});
  fireEvent.click(screen.getByRole("button",{name:m.preview.send}));
  await waitFor(()=>expect(s.sent.some((v)=>(v.fields.action as {kind:string}).kind==="text")).toBe(true));
  fireEvent.pointerUp(window,{pointerId:1}); expect(s.preview.held).toBe(false);
  const count=s.sent.length; fireEvent.click(image,{clientX:110,clientY:70}); expect(s.sent).toHaveLength(count);
});
it("keyboard hold releases on its keyup and window blur, and another keyup does not release it", async () => {
  const s = setup(); await screen.findByRole("img"); const take=screen.getByRole("button",{name:m.preview.take});
  fireEvent.keyDown(take,{key:" "}); await waitFor(()=>expect(s.preview.held).toBe(true));
  fireEvent.blur(take); fireEvent.focus(screen.getByLabelText(m.preview.text)); expect(s.preview.held).toBe(true);
  fireEvent.keyUp(window,{key:"Enter"}); expect(s.preview.held).toBe(true);
  fireEvent.keyUp(window,{key:" "}); expect(s.preview.held).toBe(false);
  fireEvent.keyDown(take,{key:"Enter"}); await waitFor(()=>expect(s.preview.held).toBe(true));
  fireEvent.blur(window); expect(s.preview.held).toBe(false);
});
it("snapshot failure is explicit, erases the image and closes the native view", async () => {
  const s=setup(); await screen.findByRole("img");
  s.next.mockRejectedValue(new Error("snapshot_unavailable"));
  vi.useFakeTimers();
  // The first timer was made before switching clocks, so trigger a fresh mounted screen for the failure.
  cleanup(); render(<PreviewScreen m={m} preview={new MachinePreview(ID,async()=>({t:"refused",reason:"not_taken"}))} close={s.close}/>);
  await act(async()=>{}); expect(screen.getByRole("alert").textContent).toBe(m.preview.unavailable); expect(screen.queryByRole("img")).toBeNull();
});
it("a session that ended for want of an act is told as idle, not as a broken machine", async () => {
  const preview = new MachinePreview(ID, async () => ({ t: "challenge" }));
  render(<PreviewScreen m={m} preview={preview} close={() => {}} />);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(m.preview.idle));
  expect(m.preview.idle).not.toBe(m.preview.unavailable); expect(screen.queryByRole("img")).toBeNull(); expect(preview.closed).toBe(true);
});
it("offers the port only with Work and closes an opening answered after the panel leaves", async () => {
  let allowed=false, answer!: (p:MachinePreview)=>void;
  const openPreview=vi.fn(()=>new Promise<MachinePreview>((r)=>{answer=r;}));
  const remote={may:()=>allowed, view:{phase:"paired",operation:{busy:false,confirm:null}},openPreview} as unknown as MacRemote;
  const drawn=render(<MachinePreviewPanel m={m} remote={remote}/>); expect(screen.queryByRole("button",{name:m.preview.open})).toBeNull();
  allowed=true; drawn.rerender(<MachinePreviewPanel m={m} remote={remote}/>);
  fireEvent.change(screen.getByLabelText(m.preview.port),{target:{value:"5173"}}); fireEvent.submit(screen.getByRole("button",{name:m.preview.open}).closest("form")!);
  expect(openPreview).toHaveBeenCalledWith(5173); drawn.unmount();
  const p=new MachinePreview(ID,async()=>({t:"done"})); await act(async()=>{answer(p);}); expect(p.closed).toBe(true);
});
it("hiding clears the picture and closes the view", async()=>{
  const s=setup(); await screen.findByRole("img");
  Object.defineProperty(document,"visibilityState",{configurable:true,value:"hidden"});
  await act(async()=>{fireEvent(document,new Event("visibilitychange"));});
  expect(s.preview.closed).toBe(true); expect(revoked).toEqual(["blob:preview-0"]);
  Object.defineProperty(document,"visibilityState",{configurable:true,value:"visible"});
});
it("React's effect rehearsal takes only one frame and leaves the live preview open", async()=>{
  const preview=new MachinePreview(ID,async()=>({t:"done"}));
  const next=vi.spyOn(preview,"nextPicture").mockResolvedValue(new Blob(["picture"],{type:"image/png"}));
  render(<StrictMode><PreviewScreen m={m} preview={preview} close={()=>{}}/></StrictMode>);
  await screen.findByRole("img"); expect(preview.closed).toBe(false); expect(next).toHaveBeenCalledTimes(1);
  await act(async()=>{cleanup();}); expect(preview.closed).toBe(true);
});
it("replacing the preview closes the old machine's window and keeps only the new raster",async()=>{
  const first=new MachinePreview(ID,async()=>({t:"done"}));
  const second=new MachinePreview("11111111-1111-4111-8111-111111111111",async()=>({t:"done"}));
  vi.spyOn(first,"nextPicture").mockResolvedValue(new Blob(["first"],{type:"image/png"}));
  vi.spyOn(second,"nextPicture").mockResolvedValue(new Blob(["second"],{type:"image/png"}));
  const close=vi.fn(); const view=render(<PreviewScreen m={m} preview={first} close={close}/>);
  await screen.findByRole("img");
  view.rerender(<PreviewScreen m={m} preview={second} close={close}/>);
  await waitFor(()=>expect(screen.getByRole("img").getAttribute("src")).toBe("blob:preview-1"));
  expect(first.closed).toBe(true);expect(second.closed).toBe(false);expect(revoked).toContain("blob:preview-0");
});
