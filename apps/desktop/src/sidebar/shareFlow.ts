// Share… on a chat (gap-share-chat; account.md "Sharing a chat or an artifact", chat.md "Rename, pin, share or delete a chat"): the
// steps behind the dialog ShareChat.tsx draws. It reads the conversation as a link of it would be made now, shows what will be shared,
// who can open it and when it stops, with "Include details" unticked, and makes the link only through the ask every public link takes.
//
// The ask (src/runtime/artifactAsks.ts, `askToShareChat`) is opened as soon as the dialog can show what will be shared, with exactly
// that plan, so the dialog is the ask: ticking "Include details" takes that ask back and opens one for the new plan, Cancel and
// Escape take it back, and Create link settles it with a yes (approval-core settles it once) and only then asks the runtime for the
// link by the ask's id. The runtime makes nothing for an ask that was not settled with a yes, or one already used.
//
// Once made, the link is copied and a toast says so. If the copy fails the dialog shows the link to copy by hand. Nothing here keeps
// the link: it is never written anywhere, and the list in Settings › Sharing never holds it.
import { t } from "../i18n";
import { isBridgeError } from "../lib/protocol";
import { answerArtifactAsk, askToShareChat, withdrawArtifactAsk } from "../runtime/artifactAsks";
import type { ChatSharePlan, ChatShareTarget } from "../runtime/chatLinks";
import type { ConversationRef } from "../threads/removeAsk";

export type SharePhase = "loading" | "ready" | "creating" | "made" | "error";

export interface ShareState {
  /** The chat the dialog is about; null while it is closed. */
  ref: ConversationRef | null;
  phase: SharePhase;
  target: ChatShareTarget | null;
  /** "Include details", unticked when the dialog opens. */
  details: boolean;
  /** Why the last step did not happen, in the person's words. */
  error: string | null;
  /** The link, shown only when it could not be copied. */
  url: string | null;
}

const CLOSED: ShareState = { ref: null, phase: "loading", target: null, details: false, error: null, url: null };

export interface ShareActions {
  target(bot: string, thread: string): Promise<ChatShareTarget>;
  create(ask: string): Promise<{ url: string }>;
  copy(text: string): Promise<boolean>;
  toast(text: string): void;
}

/** A refusal in the runtime's own words, or the plain "Couldn't create the link." for one that has none. */
function words(e: unknown): string {
  if (isBridgeError(e) && typeof e.message === "string" && e.message) return e.message;
  return t("shr.err.create");
}

export class ShareChatFlow {
  private state: ShareState = CLOSED;
  private readonly subs = new Set<() => void>();
  private ask: string | null = null;
  /** Moves on at each open and close, so an answer for a dialog that has since closed or opened again changes nothing. */
  private turn = 0;
  /** Moves on at each ask opened, so only the newest request's answer is kept. */
  private asks = 0;

  constructor(private readonly actions: ShareActions) {}

  readonly get = (): ShareState => this.state;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  };

  private set(next: Partial<ShareState>): void {
    this.state = { ...this.state, ...next };
    this.subs.forEach((fn) => fn());
  }

  /** Takes back the ask on screen, if any, so a later answer to it settles nothing. */
  private async withdraw(): Promise<void> {
    const old = this.ask;
    this.ask = null;
    if (old) await withdrawArtifactAsk(old).catch(() => undefined);
  }

  /** Opens the ask for what the dialog shows now: this conversation, with or without details. */
  private async reask(turn: number): Promise<void> {
    const { ref, target, details } = this.state;
    if (!ref || !target) return;
    // The number is taken before the withdrawal is awaited, so calls keep the order of the ticks and a slower, older one cannot
    // overtake a newer one and install an ask for details the person has since unticked.
    const mine = ++this.asks;
    await this.withdraw();
    if (turn !== this.turn || mine !== this.asks) return;
    const plan: ChatSharePlan = { ...target, bot: ref.bot, thread: ref.thread, includeDetails: details };
    const id = await askToShareChat(plan);
    // An ask a newer one has overtaken is taken back too: two ticks in a row can finish in either order, and the link must be
    // made from the plan the checkbox shows.
    if (turn !== this.turn || mine !== this.asks) {
      await withdrawArtifactAsk(id).catch(() => undefined);
      return;
    }
    this.ask = id;
  }

  async open(ref: ConversationRef): Promise<void> {
    await this.withdraw();
    const turn = ++this.turn;
    this.set({ ...CLOSED, ref });
    try {
      const target = await this.actions.target(ref.bot, ref.thread);
      if (turn !== this.turn) return;
      this.set({ phase: "ready", target });
      await this.reask(turn);
    } catch (e) {
      if (turn === this.turn) this.set({ phase: "error", error: words(e) });
    }
  }

  async setDetails(on: boolean): Promise<void> {
    if (this.state.phase !== "ready" || this.state.details === on) return;
    this.set({ details: on });
    await this.reask(this.turn);
  }

  async confirm(): Promise<void> {
    const ask = this.ask;
    if (this.state.phase !== "ready" || !ask) return;
    const turn = this.turn;
    this.set({ phase: "creating", error: null });
    this.ask = null;
    try {
      const settled = await answerArtifactAsk(ask, true);
      if (!settled.ok) throw new Error(t("shr.err.create"));
      const { url } = await this.actions.create(ask);
      if (turn !== this.turn) return;
      const copied = await this.actions.copy(url).catch(() => false);
      // The clipboard can be slow: if the dialog was cancelled and another opened meanwhile, this link is not its business.
      if (turn !== this.turn) return;
      if (copied) {
        this.actions.toast(t("shr.copied"));
        this.close();
        return;
      }
      this.set({ phase: "made", url });
    } catch (e) {
      if (turn !== this.turn) return;
      if (isBridgeError(e) && e.code === "unconfirmed") {
        // The yes was sent and its answer was lost, so a link may exist. No fresh ask is opened: pressing again could make a second
        // link. The dialog says so and points to the list of open links, where the person sees it and stops it.
        this.set({ phase: "error", error: words(e) });
        return;
      }
      // A refused or failed press leaves the dialog where it was, with a fresh ask for the same plan, so a second press asks again.
      this.set({ phase: "ready", error: e instanceof Error && !isBridgeError(e) ? e.message : words(e) });
      await this.reask(turn);
    }
  }

  /** Closes the dialog: Cancel, Escape, the veil, Done, or a link copied. A press on its way is left to finish, unseen. */
  close(): void {
    this.turn++;
    void this.withdraw();
    this.set(CLOSED);
  }
}
