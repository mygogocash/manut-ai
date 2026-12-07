// What feeds the side menu's budget pill (item 247b): the month's AI spend and cap of the workspace the switcher shows, as the
// connected runtime reads them (runtime/http/budget.ts). Only Connected has one: Practice spends nothing and a runtime on this
// computer has no shop, so neither is asked and the pill is not drawn there.
//
// The pill is read when the menu is shown, when the switcher shows another workspace, when the window comes back to the front
// (another device may have spent meanwhile), and after a chat's turn reports a cost (the chat header's tally moved, so the
// month did too). Any refusal or failure draws no pill rather than an old or guessed figure, and an answer for a workspace the
// switcher no longer shows is never drawn.
import { useEffect, useRef, useState } from "react";
import { createRuntime, runtimeKind, type RuntimeAdapter } from "../runtime";
import type { ShopBudget } from "../runtime/budget";
import type { Chat } from "../state/types";
import type { Budget } from "./Sidebar";

/** The satang every chat's turns reported since they were opened here: when it moves, a turn spent from the month. */
export function spentKey(chats: Record<string, Pick<Chat, "spent">>): number {
  let sum = 0;
  for (const c of Object.values(chats)) sum += c.spent?.costSatang ?? 0;
  return sum;
}

/** Keeps the newest read's answer only: a read that began before another is dropped when it lands, so a slow answer for the
 *  workspace shown before a switch never takes the place of the one shown now. */
export class BudgetReads {
  private seq = 0;
  constructor(private readonly ask: () => Promise<ShopBudget>) {}

  /** Reads once and gives `show` the pill's figures for `shop`, or null when the read failed or was of another workspace. */
  async read(shop: string | null, show: (b: Budget | null) => void): Promise<void> {
    const mine = ++this.seq;
    let got: Budget | null = null;
    try {
      const b = await this.ask();
      got = b.shop === shop ? { spentSatang: b.spentSatang, capSatang: b.capSatang } : null;
    } catch {
      got = null;
    }
    if (mine === this.seq) show(got);
  }
}

/** The connected runtime opens before it answers anything; a client that is open already goes on at once. */
function opened(rt: RuntimeAdapter): Promise<void> {
  return rt.status === "open" ? Promise.resolve() : rt.connect();
}

/** The pill's figures for `shop`, the workspace the switcher shows, read again whenever `spent` moves; null where there are none. */
export function useBudget(shop: string | null, spent: number): Budget | null {
  const connected = runtimeKind() === "http";
  const [budget, setBudget] = useState<Budget | null>(null);
  const reads = useRef<BudgetReads | null>(null);
  const again = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!connected) return;
    const rt = createRuntime();
    reads.current = new BudgetReads(async () => {
      await opened(rt);
      return rt.request("budget.read", {});
    });
    return () => {
      reads.current = null;
      rt.close();
    };
  }, [connected]);

  useEffect(() => {
    if (!connected) return;
    again.current = () => void reads.current?.read(shop, setBudget);
    // a figure of the workspace shown before is not drawn while this one's is read
    setBudget(null);
    again.current();
  }, [connected, shop]);

  useEffect(() => {
    if (connected && spent > 0) again.current();
  }, [connected, spent]);

  useEffect(() => {
    if (!connected) return;
    const onFocus = () => again.current();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [connected]);

  return budget;
}
