// Inline same-name LINE customer disambiguation card (item 383l):
// Shown above the composer in Manut's main chat or a task chat when a reply request matches two or more
// customers sharing the same LINE display name. Selecting one starts Nam's reply draft for that exact
// messageId without a second classifier call; sending still asks on a card in Needs you.
import { useEffect, useRef, useState } from "react";
import { Button } from "@manut/ui-kit";
import { dayTime } from "../app/time";
import { cleanDeskText } from "../canvas/deskState";
import { OpError } from "../runtime/opError";
import { getStore } from "../state/store";
import "./customerChoice.css";
import { customerChoiceText } from "./customerChoiceCopy";
import { clearPendingCustomerChoice, usePendingCustomerChoice } from "./customerChoices";

export interface CustomerChoiceCardProps {
  shop: string | null;
  chatKey: string;
  nowMs?: number;
  /** Optional pick handler override for isolated tests; defaults to `getStore().actions.pickCustomerChoice`. */
  onPick?: (messageId: string) => Promise<void>;
  /** Optional cancel handler override for isolated tests; defaults to clearing this chat's choice. */
  onCancel?: () => void;
}

export function CustomerChoiceCard({ shop, chatKey, nowMs, onPick, onCancel }: CustomerChoiceCardProps) {
  const pending = usePendingCustomerChoice(shop, chatKey);
  const [pickingId, setPickingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const genRef = useRef(0);
  const pickingRef = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      genRef.current += 1;
      pickingRef.current = null;
    };
  }, []);

  // Reset local busy/error state whenever the active shop, chat, or pending request changes.
  const pendingKey = pending ? `${pending.shop}\0${pending.chatKey}\0${pending.localMsgId}` : "";
  useEffect(() => {
    genRef.current += 1;
    pickingRef.current = null;
    setPickingId(null);
    setError(null);
  }, [pendingKey]);

  if (!pending) return null;

  const now = nowMs ?? Date.now();
  const safeAskedName = cleanDeskText(pending.name) || customerChoiceText("cc.unnamed");

  const handlePick = (messageId: string) => {
    if (pickingRef.current !== null) return;
    if (pending.unconfirmedMessageId !== undefined && pending.unconfirmedMessageId !== messageId) return;
    const gen = ++genRef.current;
    pickingRef.current = messageId;
    setPickingId(messageId);
    setError(null);
    const run = onPick ? onPick(messageId) : getStore().actions.pickCustomerChoice(chatKey, messageId);
    void run
      .then(() => {
        if (!mounted.current || genRef.current !== gen) return;
        pickingRef.current = null;
        setPickingId(null);
      })
      .catch((err: unknown) => {
        if (!mounted.current || genRef.current !== gen) return;
        pickingRef.current = null;
        setPickingId(null);
        const msg = err instanceof OpError && err.message ? err.message : customerChoiceText("cc.pickError");
        setError(msg);
      });
  };

  const handleCancel = () => {
    if (pickingRef.current !== null) return;
    if (onCancel) {
      onCancel();
    } else {
      clearPendingCustomerChoice(chatKey);
    }
  };

  return (
    <section
      className="cc-card"
      aria-label={customerChoiceText("cc.region")}
      data-testid="customer-choice-card"
      data-shop={pending.shop}
    >
      <div className="cc-head">
        <div className="cc-titles">
          <h3 className="cc-title" data-testid="customer-choice-title">
            {customerChoiceText("cc.title", { name: safeAskedName })}
          </h3>
          <p className="cc-lead">{customerChoiceText("cc.lead")}</p>
        </div>
      </div>

      {error && (
        <p className="cc-err" role="alert" data-testid="customer-choice-error">
          {error}
        </p>
      )}

      <ul className="cc-list" data-testid="customer-choice-list">
        {pending.customers.map((customer) => {
          const displayName = cleanDeskText(customer.name) || customerChoiceText("cc.unnamed");
          const preview = cleanDeskText(customer.preview);
          const atMs = Date.parse(customer.receivedAt);
          const timeText = Number.isFinite(atMs) ? dayTime(atMs, now) : "";
          const busy = pickingId !== null;
          const isThis = pickingId === customer.messageId;
          const lockedToOther =
            pending.unconfirmedMessageId !== undefined && pending.unconfirmedMessageId !== customer.messageId;
          const disabled = busy || lockedToOther;
          return (
            <li key={customer.messageId}>
              <button
                type="button"
                className="cc-opt"
                aria-disabled={disabled || undefined}
                aria-busy={isThis || undefined}
                onClick={() => handlePick(customer.messageId)}
                data-testid="customer-choice-option"
                data-message-id={customer.messageId}
              >
                <span className="cc-opt-top">
                  <span className="cc-opt-name">
                    {isThis ? `${displayName} (${customerChoiceText("cc.picking")})` : displayName}
                  </span>
                  {timeText && <span className="cc-opt-time">{timeText}</span>}
                </span>
                {preview && <span className="cc-opt-preview">{preview}</span>}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="cc-foot">
        <p className="cc-boundary" data-testid="customer-choice-boundary">
          {customerChoiceText("cc.boundary")}
        </p>
        <Button
          kind="quiet"
          why={pickingId !== null ? customerChoiceText("cc.picking") : undefined}
          onClick={handleCancel}
          testId="customer-choice-dismiss"
        >
          {customerChoiceText("cc.cancel")}
        </Button>
      </div>
    </section>
  );
}
