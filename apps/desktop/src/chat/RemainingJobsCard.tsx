// Inline follow-up card for remaining parts of a multi-job chat message (item 383k):
// Shows plainly what started and what happened to every remaining part. Waiting parts each have an explicit
// Start button (one press starts strictly one job); blocked parts explain why without silent drops.
import { useEffect, useRef, useState } from "react";
import { jobLabelIdFor, type JobLabelId } from "@manut/shop-jobs";
import { Button } from "@manut/ui-kit";
import { cleanDeskText } from "../canvas/deskState";
import { t } from "../i18n";
import { memberName } from "../lib/lead";
import { isBridgeError, type RemainingJobItem, type RemainingJobStatus } from "../lib/protocol";
import { OpError, UNCONFIRMED } from "../runtime/opError";
import { getStore, useStore } from "../state/store";
import "./remainingJobs.css";
import { remainingJobsText, type RemainingJobsKey } from "./remainingJobsCopy";
import {
  clearPendingRemainingJobs,
  remainingItemKey,
  usePendingRemainingJobs,
} from "./remainingJobs";

export interface RemainingJobsCardProps {
  shop: string | null;
  chatKey: string;
  /** Optional start handler override for isolated tests; defaults to `getStore().actions.startRemainingJob`. */
  onStart?: (item: RemainingJobItem) => Promise<void>;
  /** Optional dismiss handler override for isolated tests; defaults to clearing this chat's remaining jobs. */
  onDismiss?: () => void;
}

const KIND_KEYS: Record<JobLabelId, RemainingJobsKey> = {
  reply: "rj.kind.reply",
  post: "rj.kind.post",
  page: "rj.kind.page",
  prices: "rj.kind.prices",
  summary: "rj.kind.summary",
  books: "rj.kind.books",
};

const STATUS_KEYS: Record<RemainingJobStatus, RemainingJobsKey> = {
  waiting: "rj.status.waiting",
  member_paused: "rj.status.member_paused",
  member_off: "rj.status.member_off",
  never: "rj.status.never",
  customer_not_found: "rj.status.customer_not_found",
  customer_ambiguous: "rj.status.customer_ambiguous",
};

function labelFor(item: RemainingJobItem): string {
  const labelId = jobLabelIdFor(item.kind);
  if (labelId === "reply" && item.to) {
    const cleanName = cleanDeskText(item.to);
    if (cleanName) return remainingJobsText("rj.kind.replyTo", { name: cleanName });
  }
  return labelId ? remainingJobsText(KIND_KEYS[labelId]) : cleanDeskText(item.kind);
}

export function RemainingJobsCard({ shop, chatKey, onStart, onDismiss }: RemainingJobsCardProps) {
  const s = useStore();
  const pending = usePendingRemainingJobs(shop, chatKey);
  const [startingKey, setStartingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const genRef = useRef(0);
  const startingRef = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      genRef.current += 1;
      startingRef.current = null;
    };
  }, []);

  const pendingKey = pending ? `${pending.shop}\0${pending.chatKey}\0${pending.localMsgId}` : "";
  useEffect(() => {
    genRef.current += 1;
    startingRef.current = null;
    setStartingKey(null);
    setError(null);
  }, [pendingKey]);

  if (!pending || pending.items.length === 0) return null;

  const handleStart = (item: RemainingJobItem) => {
    if (item.status !== "waiting") return;
    const key = remainingItemKey(item);
    if (startingRef.current !== null) return;
    if (pending.unconfirmedKey !== undefined && pending.unconfirmedKey !== key) return;
    const gen = ++genRef.current;
    startingRef.current = key;
    setStartingKey(key);
    setError(null);
    const run = onStart
      ? onStart(item)
      : getStore().actions.startRemainingJob(chatKey, { kind: item.kind, ...(item.to ? { to: item.to } : {}) });
    void run
      .then(() => {
        if (!mounted.current || genRef.current !== gen) return;
        startingRef.current = null;
        setStartingKey(null);
      })
      .catch((err: unknown) => {
        if (!mounted.current || genRef.current !== gen) return;
        startingRef.current = null;
        setStartingKey(null);
        const msg =
          err instanceof OpError && err.message
            ? err.message
            : isBridgeError(err) && err.code === UNCONFIRMED
              ? t("rt.chat.askUnknown")
              : remainingJobsText("rj.startError");
        setError(msg);
      });
  };

  const handleDismiss = () => {
    if (startingRef.current !== null) return;
    if (onDismiss) {
      onDismiss();
    } else {
      clearPendingRemainingJobs(chatKey);
    }
  };

  const title = pending.started
    ? remainingJobsText("rj.titleStarted", { n: pending.items.length })
    : remainingJobsText("rj.titleNone");
  const lead = pending.started ? remainingJobsText("rj.leadStarted") : remainingJobsText("rj.leadNone");

  return (
    <section
      className="rj-card"
      aria-label={remainingJobsText("rj.region")}
      data-testid="remaining-jobs-card"
      data-shop={pending.shop}
    >
      <div className="rj-head">
        <h3 className="rj-title" data-testid="remaining-jobs-title">
          {title}
        </h3>
        <p className="rj-lead">{lead}</p>
      </div>

      {error && (
        <p className="rj-err" role="alert" data-testid="remaining-jobs-error">
          {error}
        </p>
      )}

      <ul className="rj-list" data-testid="remaining-jobs-list">
        {pending.items.map((item) => {
          const key = remainingItemKey(item);
          const who = memberName(s.bots, item.member);
          const label = labelFor(item);
          const busy = startingKey !== null;
          const isThis = startingKey === key;
          const lockedToOther = pending.unconfirmedKey !== undefined && pending.unconfirmedKey !== key;
          const why = !isThis
            ? busy
              ? remainingJobsText("rj.starting")
              : lockedToOther
                ? remainingJobsText("rj.lockedOther")
                : undefined
            : undefined;
          return (
            <li key={key} className="rj-row" data-testid="remaining-job-row" data-status={item.status}>
              <div className="rj-info">
                <span className="rj-kind">{label}</span>
                <span className="rj-status">{remainingJobsText(STATUS_KEYS[item.status], { who })}</span>
              </div>
              {item.status === "waiting" && (
                <Button
                  kind="quiet"
                  busy={isThis}
                  busyLabel={remainingJobsText("rj.starting")}
                  why={why}
                  aria-label={`${remainingJobsText("rj.start")}: ${label}`}
                  onClick={() => handleStart(item)}
                  testId="remaining-job-start"
                >
                  {remainingJobsText("rj.start")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      <div className="rj-foot">
        <p className="rj-boundary" data-testid="remaining-jobs-boundary">
          {remainingJobsText("rj.boundary")}
        </p>
        <Button
          kind="quiet"
          why={startingKey !== null ? remainingJobsText("rj.starting") : undefined}
          onClick={handleDismiss}
          testId="remaining-jobs-dismiss"
        >
          {remainingJobsText("rj.dismiss")}
        </Button>
      </div>
    </section>
  );
}
