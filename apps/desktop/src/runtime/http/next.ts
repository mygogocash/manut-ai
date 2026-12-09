// The owner's next step for a job on Connected (item 237o2; docs/decisions/237o2-job-next-connected.md): what `jobs.next` sends to
// `POST /v1/jobs/next`, what it refuses with nothing sent, how a refusal reads, and what the answer comes to. The host sends it with the
// shop's own session, remembers each press it sent, and reads the shop again after (host.ts `nextJob`).
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import type { JobNextAct } from "../mission";
import { shownTasks } from "./older";
import { redoWords } from "./redo";
import type { ShopSnapshot } from "./shop";
import { jobOf } from "./work";

export const JOBS_NEXT_PATH = "/v1/jobs/next";
/** A press's id as the API takes it (apps/api/src/jobs-next.ts `PRESS_ID`); the canvas makes them with `crypto.randomUUID()`. */
const PRESS_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ACTS: readonly JobNextAct[] = ["retry", "skip", "restart"];

/** Exactly what the API takes: the task, the act, the press's own id, and the newest run as the screen read it. */
export type NextBody = { taskId: string; act: JobNextAct; pressId: string; attemptId: string };

/** What to send for a press on the job `job` as the read shows it, or the refusal the API would give, with nothing sent. `at` is the
 *  job's latest move as the screen read it: a read that has moved past it is `moved`, as Practice answers. The run named is the
 *  read's newest, so the API refuses `moved` in turn should the job have moved again before the press reaches it. */
export function nextBody(s: ShopSnapshot, p: { job: unknown; act: unknown; id: unknown; at: unknown }):
  NextBody | { refused: "not_found" | "bad_request" | "moved" | "not_offered" } {
  if (typeof p.id !== "string" || !PRESS_ID.test(p.id) || !ACTS.includes(p.act as JobNextAct)) return { refused: "bad_request" };
  const id = typeof p.job === "string" ? p.job : "";
  const job = jobOf(s, id);
  const run = shownTasks(s).find((x) => x.id === id)?.attempts.at(-1);
  if (!job || !run) return { refused: "not_found" };
  if (p.at !== job.at) return { refused: "moved" };
  if (!(job.next ?? []).includes(p.act as JobNextAct)) return { refused: "not_offered" };
  return { taskId: id, act: p.act as JobNextAct, pressId: p.id, attemptId: run.id };
}

/** A refusal of the route, or of the host's own checks, in the owner's words; null for a code with none of its own. */
export function nextWords(code: string): string | null {
  switch (code) {
    case "moved":
      return t("job.next.moved");
    case "not_offered":
      return t("job.next.notOffered");
    case "not_redoable":
      return t("job.next.notRedoable");
    case "bad_request":
      return t("rt.change.refused");
    default:
      return redoWords(code);
  }
}

/** What the answer says: the job to show next (the same task, or a restart's new one) and whether the press was done before. Null for
 *  an answer that is not one, which the host says it could not confirm: the API may well have done it. */
export function decodeNext(json: unknown): { job: string; already: boolean } | null {
  if (!isObj(json) || typeof json.taskId !== "string" || json.taskId === "" || typeof json.already !== "boolean") return null;
  return { job: json.taskId, already: json.already };
}
