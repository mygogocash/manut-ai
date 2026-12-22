import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type Shop, type WorkerJobEntry, type WorkerJobsPage, type WorkerJobsQuery } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { DraftsView } from "../src/ops/DraftsView";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { deferred, renderWithApi, stubApi } from "./helpers";

const NOW = Date.parse("2026-11-23T03:00:00Z");

const SHOPS: Shop[] = [
  { tenant: "t1", name: "Northlight Studio", ownerName: "Fon", lineConnectionId: "line_1", consent: true },
  { tenant: "t2", name: "Willow Tutoring", ownerName: "Dao", consent: false },
];

const taskId = (n: number) => `worker-task-6a7c1f00-0000-4000-8000-${String(n).padStart(12, "0")}`;

function job(n: number, overrides: Partial<WorkerJobEntry> = {}): WorkerJobEntry {
  return { taskId: taskId(n), member: "nam", job: "reply", at: "2026-11-23T02:00:00.000Z", ending: { state: "done" },
    draft: { text: `Draft number ${n}`, at: "2026-11-23T02:00:05.000Z" }, ...overrides };
}

function page(tenant: string, jobs: WorkerJobEntry[], next: string | null = null): WorkerJobsPage {
  return { tenant, jobs, next };
}

/// Each job of the shop's list as an operator reads it.
function rows(name: string): string[] {
  return within(screen.getByRole("list", { name })).getAllByRole("listitem").map((item) => item.textContent ?? "");
}

describe("the Drafts page", () => {
  it("opens from the side menu and lists the chosen workspace's jobs newest first, each marked not sent, with none of a draft's words", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = createFakeApi({ operatorKey: readOperatorKey, now: () => NOW, webOrigin: "https://web.test" });
    // What the API holds as drafts for this shop, so the page can be held against it: it shows none of the words.
    const held = (await api.listWorkerJobs("shop_northlight", { limit: 25 })).jobs
      .flatMap((entry) => (entry.draft ? [entry.draft.text] : []));
    expect(held).toHaveLength(5);
    renderWithApi(<OpsConsole />, api);

    const menu = await screen.findByRole("navigation", { name: "Console" });
    const nav = await within(menu).findByRole("button", { name: "Drafts" });
    await within(menu).findByRole("button", { name: "Northlight Studio" });
    fireEvent.click(nav);
    expect(await screen.findByRole("heading", { name: "Drafts" })).toBeTruthy();
    expect(nav.getAttribute("aria-current")).toBe("page");
    await screen.findByRole("list", { name: "Northlight Studio's worker jobs" });
    const read = rows("Northlight Studio's worker jobs");
    expect(read).toHaveLength(7);

    // Newest first: Nam's reply to a customer, then Pim's reply that Nam has not taken up.
    expect(read[0]).toContain("Nam");
    expect(read[0]).toContain("customer messages");
    expect(read[0]).toContain("Reply to a customer");
    expect(read[0]).toContain("Done");
    expect(read[0]).toContain("Answers message msg_ploy");
    expect(read[0]).toContain("Model cost ฿0.02");
    expect(read[0]).toContain("Not sent");
    expect(read[0]).toContain("Fon approves a reply before anything is sent.");
    // A handover nobody has taken up: the member, the tag, no draft.
    expect(read[1]).toContain("Pim");
    expect(read[1]).toContain("Passed to Nam");
    expect(read[1]).toContain("Nam has not taken it up yet.");
    expect(read[1]).not.toContain("Not sent");
    // Waiting for the owner, with a draft Pim wrote, which is counted and marked, not read.
    expect(read[2]).toContain("Waiting for Fon");
    expect(read[2]).toContain("Not sent");
    // A failure, in words, with no draft.
    expect(read[3]).toContain("Ton");
    expect(read[3]).toContain("Failed");
    expect(read[3]).toContain("The workspace's recorded payments could not be read.");
    expect(read[3]).toContain("No draft was written.");
    // A job Nam passed to Ton, who did it.
    expect(read[6]).toContain("Ton");
    expect(read[6]).toContain("Sales summary");
    expect(read[6]).toContain("Nam passed this job to Ton.");
    expect(read[6]).toContain("Sales on 21 November");
    // Every draft says it has not been sent: five jobs wrote one.
    expect(read.filter((text) => text.includes("This is a draft. It has not been sent to anyone."))).toHaveLength(5);
    // The words of every one of the five are absent, and so is the Thai they were written in.
    for (const words of held) expect(document.body.textContent).not.toContain(words);
    expect(document.querySelector('[lang="th"]')).toBeNull();
    expect(screen.getByText(/The words of a draft are not shown in this console\./)).toBeTruthy();

    // Going back to a shop leaves the Drafts page.
    fireEvent.click(within(menu).getByRole("button", { name: "Willow Tutoring" }));
    expect(await screen.findByRole("heading", { name: "Willow Tutoring" })).toBeTruthy();
    expect(nav.getAttribute("aria-current")).toBeNull();
  });

  it("offers no way to send anything: the only controls are the workspace, Refresh and older jobs, and no other route is read", async () => {
    // A reply that needs the owner's approval to go out, and one more page behind it.
    const listWorkerJobs = vi.fn(async (): Promise<WorkerJobsPage> => page("t1", [
      job(2, { draft: { text: "Hello Ploy, your files go out today.", at: "2026-11-23T02:00:05.000Z",
        about: { messageId: "msg_1" }, send: { answer: "ask", kind: "reply" } } }),
    ], taskId(2)));
    // Every other route fails loudly if it is reached (stubApi), so a send, a proposal or a decision would fail this test.
    const { container } = renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />,
      stubApi({ listWorkerJobs }));
    await screen.findByRole("list", { name: "Northlight Studio's worker jobs" });

    const buttons = screen.getAllByRole("button").map((button) => button.textContent);
    expect(buttons).toEqual(["Refresh", "Show older jobs"]);
    expect(screen.queryByRole("button", { name: /send|post|publish|approve|propose|reply/i })).toBeNull();
    expect(container.querySelector("form, textarea, input")).toBeNull();
    expect(container.querySelector("a[href]")).toBeNull();
    // It says so, in words, more than once.
    expect(screen.getAllByText(/has not been sent to anyone/).length).toBeGreaterThan(1);
    // The reply's words, and the customer they name, are not on the page.
    expect(container.textContent).not.toContain("Hello Khun Ploy");
    expect(listWorkerJobs).toHaveBeenCalledTimes(1);
  });

  it("pages back through older jobs, and starts from the newest page again after a refresh or another workspace", async () => {
    const listWorkerJobs = vi.fn(async (tenant: string, query: WorkerJobsQuery = {}): Promise<WorkerJobsPage> => {
      if (tenant === "t2") return page("t2", [job(9, { member: "ton", job: "daily_summary" })]);
      if (!query.before) return page("t1", [job(3), job(2)], taskId(2));
      return page("t1", [job(1)]);
    });
    renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />, stubApi({ listWorkerJobs }));

    await screen.findByRole("list", { name: "Northlight Studio's worker jobs" });
    expect(rows("Northlight Studio's worker jobs")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Show older jobs" }));
    await waitFor(() => expect(rows("Northlight Studio's worker jobs")).toHaveLength(3));
    expect(rows("Northlight Studio's worker jobs")[2]).toContain(taskId(1));
    expect(screen.queryByRole("button", { name: "Show older jobs" })).toBeNull();
    expect(listWorkerJobs.mock.calls).toEqual([["t1", { limit: 10 }], ["t1", { before: taskId(2), limit: 10 }]]);

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(rows("Northlight Studio's worker jobs")).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Show older jobs" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "t2" } });
    await screen.findByRole("list", { name: "Willow Tutoring's worker jobs" });
    expect(rows("Willow Tutoring's worker jobs")).toEqual([expect.stringContaining("Sales summary")]);
  });

  it("shows a page that comes back empty while there is more to read, and still offers the next page", async () => {
    const listWorkerJobs = vi.fn(async (_tenant: string, query: WorkerJobsQuery = {}): Promise<WorkerJobsPage> =>
      query.before ? page("t1", [job(1)]) : page("t1", [], taskId(5)));
    renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />, stubApi({ listWorkerJobs }));
    fireEvent.click(await screen.findByRole("button", { name: "Show older jobs" }));
    await screen.findByRole("list", { name: "Northlight Studio's worker jobs" });
    expect(rows("Northlight Studio's worker jobs")).toEqual([expect.stringContaining(taskId(1))]);
    expect(screen.queryByRole("button", { name: "Show older jobs" })).toBeNull();
  });

  it("marks each way a job stands: running, done, failed, waiting for the owner, passed on, cancelled", async () => {
    const listWorkerJobs = vi.fn(async (): Promise<WorkerJobsPage> => page("t1", [
      job(6, { ending: { state: "running" }, draft: null }),
      job(5, { ending: { state: "cancelled" }, draft: null }),
      job(4, { ending: { state: "handed_over", to: "ton" }, member: "nam", job: "daily_summary", draft: null }),
      job(3, { ending: { state: "awaiting_owner" } }),
      job(2, { ending: { state: "failed", reason: "budget" }, draft: null }),
      job(1, { member: "ton", passedFrom: "nam", job: "daily_summary", costSatang: 129000 }),
    ]));
    renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />, stubApi({ listWorkerJobs }));
    await screen.findByRole("list", { name: "Northlight Studio's worker jobs" });
    const read = rows("Northlight Studio's worker jobs");
    expect(read[0]).toContain("Running");
    expect(read[0]).toContain("Still working on it.");
    expect(read[0]).toContain("No draft yet.");
    expect(read[1]).toContain("Cancelled");
    expect(read[1]).toContain("It was stopped before it finished.");
    expect(read[2]).toContain("Passed to Ton");
    expect(read[2]).toContain("Ton has not taken it up yet.");
    expect(read[3]).toContain("Waiting for Fon");
    expect(read[4]).toContain("Failed");
    expect(read[4]).toContain("The workspace's model budget ran out.");
    expect(read[5]).toContain("Nam passed this job to Ton.");
    expect(read[5]).toContain("Model cost ฿1,290");
  });

  it("shows a code or a member it does not know yet as it is, rather than dropping the job", async () => {
    const listWorkerJobs = vi.fn(async (): Promise<WorkerJobsPage> => page("t1", [
      job(1, { member: "kit" as never, job: "refund" as never, ending: { state: "failed", reason: "flood" }, draft: null }),
    ]));
    renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />, stubApi({ listWorkerJobs }));
    await screen.findByRole("list", { name: "Northlight Studio's worker jobs" });
    const [only] = rows("Northlight Studio's worker jobs");
    expect(only).toContain("kit");
    expect(only).toContain("refund");
    expect(only).toContain("Reason: flood.");
  });

  it("shows a busy state while the first page is read", async () => {
    const answer = deferred<WorkerJobsPage>();
    renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />,
      stubApi({ listWorkerJobs: () => answer.promise }));
    expect(screen.getByLabelText("Loading drafts")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Northlight Studio's worker jobs" })).toBeNull();
    answer.resolve(page("t1", [job(1)]));
    await screen.findByRole("list", { name: "Northlight Studio's worker jobs" });
    expect(screen.queryByLabelText("Loading drafts")).toBeNull();
  });

  it("says when the team has done nothing for the workspace yet, and when there are no workspaces", async () => {
    const listWorkerJobs = vi.fn(async (tenant: string): Promise<WorkerJobsPage> => page(tenant, []));
    const first = renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />, stubApi({ listWorkerJobs }));
    expect(await screen.findByText("Nobody on the team has worked for this workspace yet.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Northlight Studio's worker jobs" })).toBeNull();
    first.unmount();
    renderWithApi(<DraftsView shops={[]} tenant={null} onForget={() => {}} />, stubApi({}));
    expect(await screen.findByText("No workspaces yet.")).toBeTruthy();
  });

  it("says so when the jobs cannot be read, and offers another key when the API refuses this one", async () => {
    let answer: ApiError = new ApiError(503, "drafts_unavailable");
    const listWorkerJobs = vi.fn(async () => { throw answer; });
    const onForget = vi.fn();
    renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={onForget} />, stubApi({ listWorkerJobs }));
    expect((await screen.findByRole("alert")).textContent).toContain("The API could not read this workspace's jobs.");
    // A failed read is never shown as an empty shop.
    expect(screen.queryByText("Nobody on the team has worked for this workspace yet.")).toBeNull();
    answer = new ApiError(403, "forbidden");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/The API refused the operator key/);
    fireEvent.click(screen.getByRole("button", { name: "Enter another key" }));
    expect(onForget).toHaveBeenCalledTimes(1);
  });

  it("says so when the workspace list itself cannot be read, and offers to try again or to enter another key", async () => {
    const onRetry = vi.fn();
    const onForget = vi.fn();
    // Every route fails loudly if it is reached, so reading jobs for a shop nobody could list would fail this test.
    const first = renderWithApi(
      <DraftsView shops={null} tenant={null} listError={new ApiError(0, "network")} onRetry={onRetry} onForget={onForget} />,
      stubApi({}));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not reach the API.");
    expect(screen.queryByLabelText("Loading drafts")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    first.unmount();
    renderWithApi(
      <DraftsView shops={null} tenant={null} listError={new ApiError(403, "forbidden")} onRetry={onRetry} onForget={onForget} />,
      stubApi({}));
    await screen.findByText(/The API refused the operator key/);
    fireEvent.click(screen.getByRole("button", { name: "Enter another key" }));
    expect(onForget).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("drops an older page that arrives after the workspace was changed, so it is never shown under another workspace's jobs", async () => {
    const older = deferred<WorkerJobsPage>();
    const listWorkerJobs = vi.fn(async (tenant: string, query: WorkerJobsQuery = {}): Promise<WorkerJobsPage> => {
      if (tenant === "t2") return page("t2", [job(9, { member: "ton" })]);
      return query.before ? older.promise : page("t1", [job(3)], taskId(3));
    });
    renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />, stubApi({ listWorkerJobs }));
    fireEvent.click(await screen.findByRole("button", { name: "Show older jobs" }));
    fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "t2" } });
    await screen.findByRole("list", { name: "Willow Tutoring's worker jobs" });
    older.resolve(page("t1", [job(1)]));
    await waitFor(() => expect(listWorkerJobs).toHaveBeenCalledTimes(3));
    // The late page is Northlight Studio's job 1: its task id would show under Willow Tutoring's jobs if it were kept.
    expect(document.body.textContent).not.toContain(taskId(1));
    expect(rows("Willow Tutoring's worker jobs")).toHaveLength(1);
  });

  it("draws no word of a draft, on the first page or on an older one", async () => {
    // Two pages, each with a reply that names a customer: neither page's words may reach the screen. That the loader drops
    // them before the page keeps them is held by redact.test.ts.
    const listWorkerJobs = vi.fn(async (_tenant: string, query: WorkerJobsQuery = {}): Promise<WorkerJobsPage> =>
      query.before
        ? page("t1", [job(1, { draft: { text: "Khun Arthit, your order is packed.", at: "2026-11-22T02:00:05.000Z" } })])
        : page("t1", [job(2, { draft: { text: "Hi Khun Ploy, it ships today.", at: "2026-11-23T02:00:05.000Z" } })], taskId(2)));
    const { container } = renderWithApi(<DraftsView shops={SHOPS} tenant="t1" onForget={() => {}} />,
      stubApi({ listWorkerJobs }));
    await screen.findByRole("list", { name: "Northlight Studio's worker jobs" });
    fireEvent.click(screen.getByRole("button", { name: "Show older jobs" }));
    await waitFor(() => expect(rows("Northlight Studio's worker jobs")).toHaveLength(2));
    expect(container.textContent).not.toMatch(/Khun Ploy|Khun Arthit|it ships today|is packed/);
    expect(container.innerHTML).not.toMatch(/Khun Ploy|Khun Arthit|it ships today|is packed/);
    // Each job still says it holds a draft that was not sent.
    expect(screen.getAllByText("Not sent")).toHaveLength(2);
  });
});
