import { adminFetch, tenantSession } from "./authenticated-fixtures";
import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Env } from "../src/index";

const OPERATOR = { authorization: "Bearer test-key" };
let SESSION = { authorization: "" };
beforeEach(async () => { SESSION = await tenantSession("apple:flags-fixture"); });

async function admin(body: Record<string, unknown>) {
  return adminFetch("https://test/v1/admin/flags", {
    method: "PUT",
    headers: { "content-type": "application/json", ...OPERATOR },
    body: JSON.stringify(body),
  });
}

async function adminGet() {
  return adminFetch("https://test/v1/admin/flags", { headers: OPERATOR });
}

function draft(id: string) {
  return {
    id,
    title: "t",
    objective: "o",
    state: "draft",
    location: "cloud",
    funding: "cloudBYOK",
    criteria: [],
    updatedAt: new Date().toISOString(),
  };
}

async function create(id: string, key: string) {
  return SELF.fetch("https://test/v1/tasks", {
    method: "POST",
    headers: { "content-type": "application/json", ...SESSION, "idempotency-key": key },
    body: JSON.stringify(draft(id)),
  });
}

describe("capability flags and kill switches", () => {
  it("keeps administration on the operator key", async () => {
    expect((await adminFetch("https://test/v1/admin/flags")).status).toBe(403);
    expect(
      (
        await adminFetch("https://test/v1/admin/flags", {
          method: "PUT",
          headers: { "content-type": "application/json", authorization: "Bearer test-key-wrong" },
          body: JSON.stringify({ officeCloud: false }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await admin({ officeCloud: "yes" } as unknown as Record<string, unknown>)
      ).status,
    ).toBe(400);
  });

  it("disabling cloud work blocks new tasks and commands until re-enabled", async () => {
    const id = `flag-task-${Date.now()}`;
    expect((await admin({ officeCloud: false })).status).toBe(200);
    const view = (await (await adminGet()).json()) as { officeCloud?: boolean };
    expect(view.officeCloud).toBe(false);

    const blocked = await create(id, "flag-k1");
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { error?: string; feature?: string }).feature).toBe("officeCloud");

    const command = await SELF.fetch(`https://test/v1/tasks/${id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json", ...SESSION, "idempotency-key": "flag-k2" },
      body: JSON.stringify({ type: "queue" }),
    });
    expect(command.status).toBe(403);

    expect((await admin({ officeCloud: true })).status).toBe(200);
    expect((await create(id, "flag-k3")).status).toBe(200);
  });

  it("keeps officeInbound off by default, and only the operator turns it on", async () => {
    // wrangler.test.json sets no OFFICE_INBOUND, like every deployed config,
    // and no test before this one writes the dynamic record.
    const initial = (await (await adminGet()).json()) as { officeInbound?: boolean };
    expect(initial.officeInbound).toBe(false);
    expect((await admin({ officeInbound: "yes" } as unknown as Record<string, unknown>)).status).toBe(400);
    expect((await admin({ officeInbound: true })).status).toBe(200);
    expect(((await (await adminGet()).json()) as { officeInbound?: boolean }).officeInbound).toBe(true);
    expect((await admin({ officeInbound: false })).status).toBe(200);
    expect(((await (await adminGet()).json()) as { officeInbound?: boolean }).officeInbound).toBe(false);
  });

  it("keeps ownerLine off by default, and only the operator turns it on", async () => {
    // wrangler.test.json sets no OWNER_LINE, and scripts/one-origin-contract.mjs checks that no deployed
    // environment does, so nothing reaches a shop's owner on LINE until the operator turns it on.
    const initial = (await (await adminGet()).json()) as { ownerLine?: boolean };
    expect(initial.ownerLine).toBe(false);
    expect((await admin({ ownerLine: "yes" } as unknown as Record<string, unknown>)).status).toBe(400);
    expect((await admin({ ownerLine: true })).status).toBe(200);
    expect(((await (await adminGet()).json()) as { ownerLine?: boolean }).ownerLine).toBe(true);
    expect((await admin({ ownerLine: false })).status).toBe(200);
    expect(((await (await adminGet()).json()) as { ownerLine?: boolean }).ownerLine).toBe(false);
  });

  it("keeps stripePayments off by default, and only the operator turns it on", async () => {
    // wrangler.test.json sets no STRIPE_PAYMENTS, and scripts/one-origin-contract.mjs checks that no deployed environment
    // does, so no payment link is made and Stripe's webhook records nothing until the operator turns it on.
    const initial = (await (await adminGet()).json()) as { stripePayments?: boolean };
    expect(initial.stripePayments).toBe(false);
    expect((await admin({ stripePayments: "yes" } as unknown as Record<string, unknown>)).status).toBe(400);
    expect((await admin({ stripePayments: true })).status).toBe(200);
    expect(((await (await adminGet()).json()) as { stripePayments?: boolean }).stripePayments).toBe(true);
    expect((await admin({ stripePayments: false })).status).toBe(200);
    expect(((await (await adminGet()).json()) as { stripePayments?: boolean }).stripePayments).toBe(false);
  });

  it("keeps reports off by default, and only the operator turns it on", async () => {
    // wrangler.test.json sets no REPORTS_ENABLED, and scripts/one-origin-contract.mjs checks that no deployed environment
    // does, so POST /v1/reports answers 404 and stores nothing until the operator turns it on.
    const initial = (await (await adminGet()).json()) as { reports?: boolean };
    expect(initial.reports).toBe(false);
    expect((await admin({ reports: "yes" } as unknown as Record<string, unknown>)).status).toBe(400);
    expect((await admin({ reports: true })).status).toBe(200);
    expect(((await (await adminGet()).json()) as { reports?: boolean }).reports).toBe(true);
    expect((await admin({ reports: false })).status).toBe(200);
    expect(((await (await adminGet()).json()) as { reports?: boolean }).reports).toBe(false);
  });

  it("reads the var BUDDY_CHAT as buddyChat's default: exactly \"1\" is on, and \"on\" is not (item 102l-4)", async () => {
    // wrangler.jsonc's dev block sets BUDDY_CHAT to "1" by the owner's decision of 3 Dec 2026 (scripts/one-origin-contract.mjs pins
    // it). Only that string turns the switch on, as OFFICE_CLOUD and the others are read: written "on", as EMAIL_SIGN_IN and
    // SELF_SERVE_SHOPS are, it would leave Buddy's chat off without a word. This only reads, and never writes the operator's
    // record, which would win over the var.
    const flagsWith = async (vars: Partial<Env>) => {
      const response = await adminFetch("https://test/v1/admin/flags", { headers: OPERATOR }, { ...(env as unknown as Env), ...vars });
      expect(response.status).toBe(200);
      return (await response.json()) as { buddyChat?: boolean };
    };
    expect((await flagsWith({})).buddyChat).toBe(false);
    expect((await flagsWith({ BUDDY_CHAT: "1" })).buddyChat).toBe(true);
    for (const wrong of ["on", "true", "0", ""]) {
      expect((await flagsWith({ BUDDY_CHAT: wrong })).buddyChat, `BUDDY_CHAT ${JSON.stringify(wrong)}`).toBe(false);
    }
  });

  it("keeps chatJobs off by default, whatever the chat's switch says, and only the operator turns it on (item 383a)", async () => {
    // wrangler.test.json sets no CHAT_JOBS, and scripts/one-origin-contract.mjs checks that no deployed environment does, so
    // nothing an owner writes is read into a job until the operator says. The var is read as BUDDY_CHAT is, and first, since the
    // operator's record wins over it once this test has written one.
    const flagsWith = async (vars: Partial<Env>) => {
      const response = await adminFetch("https://test/v1/admin/flags", { headers: OPERATOR }, { ...(env as unknown as Env), ...vars });
      expect(response.status).toBe(200);
      return (await response.json()) as { chatJobs?: boolean };
    };
    expect((await flagsWith({})).chatJobs).toBe(false);
    expect((await flagsWith({ BUDDY_CHAT: "1" })).chatJobs).toBe(false);
    expect((await flagsWith({ CHAT_JOBS: "1" })).chatJobs).toBe(true);
    for (const wrong of ["on", "true", "0", ""]) {
      expect((await flagsWith({ CHAT_JOBS: wrong })).chatJobs, `CHAT_JOBS ${JSON.stringify(wrong)}`).toBe(false);
    }
    expect((await admin({ chatJobs: "yes" } as unknown as Record<string, unknown>)).status).toBe(400);
    expect((await admin({ chatJobs: true })).status).toBe(200);
    expect((await flagsWith({})).chatJobs).toBe(true);
    expect((await admin({ chatJobs: false })).status).toBe(200);
    expect((await flagsWith({ CHAT_JOBS: "1" })).chatJobs).toBe(false);
  });

  it("reads back routine and write flags", async () => {
    expect((await admin({ officeRoutines: false, officeExternalWrites: false })).status).toBe(200);
    const view = (await (await adminGet()).json()) as {
      officeRoutines?: boolean;
      officeExternalWrites?: boolean;
    };
    expect(view.officeRoutines).toBe(false);
    expect(view.officeExternalWrites).toBe(false);
    expect((await admin({ officeRoutines: true, officeExternalWrites: true })).status).toBe(200);
  });

  it("gates action proposals and attempt writes on their kill switches", async () => {
    const id = `flag-task-${Date.now()}-gates`;
    expect((await create(id, "flag-g1")).status).toBe(200);
    const claim = await SELF.fetch(`https://test/v1/tasks/${id}/attempts`, {
      method: "POST",
      headers: { "content-type": "application/json", ...SESSION },
      body: JSON.stringify({ executorId: "exec-1", inputRevision: "r1" }),
    });
    expect(claim.status).toBe(200);
    const attemptId = ((await claim.json()) as { id: string }).id;

    expect((await admin({ officeCloud: false })).status).toBe(200);
    const noPropose = await SELF.fetch(`https://test/v1/tasks/${id}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...SESSION },
      body: JSON.stringify({}),
    });
    expect(noPropose.status).toBe(403);
    expect(((await noPropose.json()) as { feature?: string }).feature).toBe("officeCloud");
    const noBeat = await SELF.fetch(`https://test/v1/tasks/${id}/attempts/${attemptId}/heartbeat`, {
      method: "POST",
      headers: { "content-type": "application/json", ...SESSION },
      body: JSON.stringify({ fence: 1 }),
    });
    expect(noBeat.status).toBe(403);
    expect(((await noBeat.json()) as { feature?: string }).feature).toBe("officeCloud");
    expect((await admin({ officeCloud: true })).status).toBe(200);

    expect((await admin({ officeExternalWrites: false })).status).toBe(200);
    const noExternal = await SELF.fetch(`https://test/v1/tasks/${id}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...SESSION },
      body: JSON.stringify({}),
    });
    expect(noExternal.status).toBe(403);
    expect(((await noExternal.json()) as { feature?: string }).feature).toBe("officeExternalWrites");
    expect((await admin({ officeExternalWrites: true })).status).toBe(200);
  });

  it("blocks dispatch on either kill switch, before reading the body", async () => {
    const id = `flag-task-${Date.now()}-dispatch`;
    expect((await create(id, "flag-d1")).status).toBe(200);
    const dispatch = (body: object) =>
      SELF.fetch(`https://test/v1/tasks/${id}/actions/act-1/dispatch`, {
        method: "POST",
        headers: { "content-type": "application/json", ...SESSION },
        body: JSON.stringify(body),
      });
    const shaped = { grantRevision: 1 };

    expect((await admin({ officeCloud: false })).status).toBe(200);
    const noCloud = await dispatch(shaped);
    expect(noCloud.status).toBe(403);
    expect(((await noCloud.json()) as { feature?: string }).feature).toBe("officeCloud");
    expect((await admin({ officeCloud: true, officeExternalWrites: false })).status).toBe(200);
    const noWrites = await dispatch(shaped);
    expect(noWrites.status).toBe(403);
    expect(((await noWrites.json()) as { feature?: string }).feature).toBe("officeExternalWrites");

    // Past both switches, the same body reaches validation instead.
    expect((await admin({ officeExternalWrites: true })).status).toBe(200);
    expect((await dispatch({})).status).toBe(400);
  });
});
