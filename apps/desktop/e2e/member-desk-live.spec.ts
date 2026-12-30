// Live-step desk pages, worker-reported marked lines (384c), and open member-to-member asks (385c).
import { expect, test, type Page } from "@playwright/test";
import { inLanguage } from "./home-news";
import { homeOpen, startDone } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function openLiveStepDesk(page: Page) {
  await page.goto("/");
  await homeOpen(page);
  await startDone(page);
  await page.evaluate(async () => {
    const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): {
        actions: {
          missionJob: (jobId: string) => Promise<unknown>;
          openJob: (jobId: string) => void;
        };
      };
    };
    const s = getStore();
    const nowSec = Math.floor(Date.now() / 1000);
    const liveJob = {
      id: "live-384c-demo",
      title: "Reply to Ploy about shipping",
      bot: "nam",
      stage: "drafted",
      at: nowSec,
      rev: 2,
      goal: "Answer Ploy's shipping question from confirmed facts.",
      again: null,
      steps: [{ stage: "drafted", at: nowSec }],
      summary: "Prepared a reply quoting confirmed free shipping.",
      draft: "Orders over ฿800 ship free and leave tomorrow at 09:00.",
      recipients: [],
      costSatang: 14,
      tookSeconds: 11,
      trace: [
        {
          stepId: "step-msg",
          confirmedDone: true,
          tool: "messages.read",
          found: "Reading customer message",
          ms: 280,
          costSatang: 0,
          tokens: null,
          result: "pass",
          saw: "Customer •••• asked about shipping fee.\nOrder total is ฿950.",
          live: { kind: "read_message", status: "done", member: "nam", page: "message", refId: "msg-1", customerMasked: true },
        },
        {
          stepId: "step-facts",
          confirmedDone: true,
          tool: "facts.read",
          found: "Reading confirmed facts",
          ms: 210,
          costSatang: 0,
          tokens: null,
          result: "pass",
          saw: "L1: Standard delivery takes 2 days.\nL2: Free shipping on orders over ฿800.\nL3: Gift wrap costs ฿50.",
          live: { kind: "read_facts", status: "done", member: "nam", page: "facts", refId: "facts-1", customerMasked: false },
        },
        {
          stepId: "step-ask-ton",
          confirmedDone: true,
          tool: "member.ask",
          found: "Checked tomorrow morning dispatch with Ton",
          ms: 420,
          costSatang: 0,
          tokens: null,
          result: "pass",
          saw: "Nam asked Ton about tomorrow morning dispatch. Ton confirmed orders leave at 09:00.",
          live: {
            kind: "ask_member",
            status: "done",
            member: "nam",
            page: "member_ask",
            askedMember: "ton",
            mailMessageId: "mail-385c-1",
            customerMasked: true,
          },
        },
        {
          stepId: "step-draft",
          confirmedDone: true,
          tool: "reply.draft",
          found: "Saving the draft",
          ms: 820,
          costSatang: 14,
          tokens: 280,
          result: "pass",
          saw: "Orders over ฿800 ship free and leave tomorrow at 09:00.",
          live: {
            kind: "save_draft",
            status: "done",
            member: "nam",
            page: "draft",
            refId: "draft-1",
            customerMasked: true,
            sources: [
              { kind: "message", refId: "msg-1", lineIds: ["L2"], masked: true },
              { kind: "facts", refId: "facts-1", lineIds: ["L2"], masked: true },
            ],
          },
        },
      ],
    };
    const orig = s.actions.missionJob.bind(s.actions);
    s.actions.missionJob = async (id: string) => (id === liveJob.id ? liveJob : orig(id));
    s.actions.openJob(liveJob.id);
  });
}

test("switches between worker-reported pages, highlights exact reported source lines, and opens member-to-member asks", async ({ page }) => {
  await openLiveStepDesk(page);

  await expect(page.getByTestId("canvas")).toBeVisible();
  await expect(page.getByTestId("desk-page-tabs")).toBeVisible();
  await expect(page.getByTestId("desk-sources")).toBeVisible();
  await expect(page.getByTestId("desk-masked")).toBeVisible();
  // DESK_MANY_ENABLED stays strictly false.
  await expect(page.getByTestId("desk-many")).toHaveCount(0);

  // Switch to Confirmed facts page and verify ONLY the worker-reported L2 line is marked.
  await page.getByTestId("desk-page-tab-facts").click();
  await expect(page.getByTestId("desk-page")).toHaveAttribute("data-page-kind", "facts");
  const used = page.getByTestId("desk-used-line");
  await expect(used).toHaveCount(1);
  await expect(used).toContainText("Free shipping on orders over ฿800.");
  await expect(page.getByTestId("desk-back-to-now")).toBeVisible();

  // Switch to Customer message page and verify L2 is marked and privacy mask badge is shown.
  await page.getByTestId("desk-page-tab-message").click();
  await expect(page.getByTestId("desk-page")).toHaveAttribute("data-page-kind", "message");
  await expect(page.getByTestId("desk-used-line")).toContainText("Order total is ฿950.");
  await expect(page.getByTestId("desk-masked")).toBeVisible();

  // Return to live/now view via Back to now.
  await page.getByTestId("desk-back-to-now").click();
  await expect(page.getByTestId("desk-back-to-now")).toHaveCount(0);

  // 385c: Open member-to-member ask shows two faces ("Nam asked Ton") and expands what was said.
  await expect(page.getByTestId("desk-member-ask-who")).toHaveText("Nam asked Ton");
  await expect(page.getByTestId("desk-member-ask-body")).toHaveCount(0);
  await page.getByTestId("desk-member-ask-toggle").click();
  await expect(page.getByTestId("desk-member-ask-body")).toBeVisible();
  await expect(page.getByTestId("desk-member-ask-said")).toContainText("Ton confirmed orders leave at 09:00.");
  await expect(page.getByTestId("desk-member-ask-boundary")).toContainText("never approve sending, posting, paying, or deleting");

  // Verify Thai locale renders cleanly for both 384c and 385c labels.
  await inLanguage(page, "th");
  await expect(page.getByTestId("desk-member-ask-who")).toHaveText("Nam ถาม Ton");
  await expect(page.getByTestId("desk-page-tab-facts")).toContainText("ข้อมูลที่ยืนยันแล้ว");
});
