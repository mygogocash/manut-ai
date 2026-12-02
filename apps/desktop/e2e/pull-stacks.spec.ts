// Item 159: browser-only stand-ins. CI runs this spec; it never calls GitHub or starts an agent.
import { expect, test, type Page } from "@playwright/test";
import { openCode, startDone } from "./start";
const ROOT = "/home/you/code/shop-site";
const REPO = "shop/site";
async function openPull(page: Page) {
  await openCode(page);
  await page.getByTestId("tasks-open").click();
  await page.getByTestId("tasks-scope-pulls").click();
  await page.locator('[data-testid="prs-row"][data-pull="github:shop/site:2"]').click();
  await expect(page.getByTestId("prs-stack").getByTestId("prs-stack-chip")).toHaveText("Stack 3 · All green");
}
const writes = (page: Page) => page.evaluate(() => ((window as any).__manutTaskCalls ?? []).filter((c: any) => c.op === "pullStackWrite"));
test.beforeEach(async ({page}) => {
  await page.addInitScript(({root,repo}) => {
    const w = window as any;
    localStorage.removeItem("manut.tasks"); localStorage.removeItem("manut.kit.projects");
    w.__manutMockAgents=["claude"];
    w.__manutBranches = {[root]:"main"};
    w.__manutLanes = [{worktree:`${root}-lanes/kept`,dir:`${root}-lanes/kept`,branch:"kit/kept",base:"main",project:root,made:1}];
    const nodes=[1,2,3].map(n=>({number:n,title:`Request ${n}`,url:`https://github.com/${repo}/pull/${n}`,state:"OPEN",isDraft:false,isCrossRepository:false,headRefName:`b${n}`,headRefOid:String(n).repeat(40),baseRefName:n===1?"main":`b${n-1}`,mergeable:"MERGEABLE",mergeStateStatus:"CLEAN",reviewDecision:"APPROVED",updatedAt:"2026-11-29",isMergeQueueEnabled:false,mergeQueueEntry:null}));
    const rows=nodes.map(n=>({number:n.number,title:n.title,state:"open",url:n.url,labels:[],author:"noi",created:1,updated:2,checks:{passed:1,failed:0,pending:0,total:1},head:n.headRefName,same:true,from:repo,review:"approved",conflict:false,base:n.baseRefName}));
    w.__manutTasks={remotes:{[root]:{source:"github",repo}},boards:{[`github:${repo}`]:rows},stacks:{[repo]:{nodes,defaultBranch:"main",methods:["merge","squash"]}}};
  },{root:ROOT,repo:REPO});
  await page.goto("/"); await startDone(page); await openPull(page);
});
test("row chip, whole bottom-first ask, Cancel, and a double Yes that settles once",async({page})=>{
  await expect(page.locator('[data-testid="prs-row"][data-pull="github:shop/site:2"]').getByTestId("prs-stack-chip")).toHaveText("Stack 3 · All green");
  await page.getByTestId("prs-stack-ask").click();
  const ask=page.getByTestId("prs-stack-approval");
  for(const n of [1,2,3]) {
    // the first request merges into main; each one above it lands on main once the one below has merged and GitHub has moved it
    await expect(ask.locator("li").nth(n-1)).toContainText(n===1?"Request #1: b1 into main · squash":`Request #${n}: b${n} into main once #${n-1} has merged and GitHub has moved it off b${n-1} · squash`);
    await expect(ask.locator("li").nth(n-1)).toContainText(String(n).repeat(40));
  }
  expect(await writes(page)).toHaveLength(0);
  await page.getByTestId("prs-stack-no").click(); expect(await writes(page)).toHaveLength(0);
  await page.getByTestId("prs-stack-ask").click();
  await page.getByTestId("prs-stack-yes").evaluate(button=>{(button as HTMLButtonElement).click();(button as HTMLButtonElement).click();});
  await expect(page.getByTestId("prs-stack-done")).toContainText("The named requests merged.");
  expect(await writes(page)).toHaveLength(1);
});
test("a changed upper head merges nothing; closing a waiting ask withdraws it",async({page})=>{
  await page.getByTestId("prs-stack-ask").click();
  await page.evaluate(()=>{(window as any).__manutTasks.stacks["shop/site"].nodes[2].headRefOid="f".repeat(40);});
  await page.getByTestId("prs-stack-yes").click();
  await expect(page.getByTestId("prs-stack-done")).toContainText("Stopped at request #3"); expect(await writes(page)).toHaveLength(0);
  await page.getByTestId("prs-stack-ask").click();
  await expect(page.getByTestId("prs-stack-approval")).toBeVisible();
  await page.getByTestId("prs-detail").getByRole("button",{name:"Close",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>((window as any).__manutTaskCalls??[]).filter((c:any)=>c.op==="pullStackWithdraw").length)).toBe(1);
});
test("Restack fills a request lane's first box, unsent, with requests and bases",async({page})=>{
  await page.getByTestId("prs-start-lane").click();
  await page.getByTestId("session-menu").getByTestId("session-chat-claude").click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft","true");
  await openPull(page);
  await page.getByTestId("prs-restack").click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft","true");
  const box=page.getByTestId("composer");
  await expect(box).toHaveValue(/Request #1: head "b1", base "main"/);
  await expect(box).toHaveValue(/Request #3: head "b3", base "b2"/);
  expect(await writes(page)).toHaveLength(0);
  expect(await page.evaluate(()=>((window as any).__manutSessionCalls??[]).filter((c:any)=>c.op==="start"||c.op==="chat.start"||(c.op==="chat.input"&&c.input?.kind==="send")))).toEqual([]);
});
test("the ask says queue before Yes and stops above the queued layer",async({page})=>{
  await page.evaluate(()=>{(window as any).__manutTasks.stacks["shop/site"].nodes[0].isMergeQueueEnabled=true;});
  await page.getByTestId("prs-stack-ask").click();
  await expect(page.getByTestId("prs-stack-approval")).toContainText("Add this request to its base’s merge queue");
  expect(await writes(page)).toHaveLength(0);
  await page.getByTestId("prs-stack-yes").click();
  await expect(page.getByTestId("prs-stack-done")).toContainText("Added to the merge queue.");
  await expect(page.getByTestId("prs-stack-done")).toContainText("Completed in order: #1");
});
