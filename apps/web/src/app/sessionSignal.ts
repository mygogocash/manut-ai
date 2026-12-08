/// The one word every tab of this browser hears when the owner's sign-in ends in any of them (CodeRabbit on #867).
///
/// The owner app ends a session in one place (`clearSessionState` in OwnerApp.tsx: sign-out, a session the server ended, a
/// deleted account), and it says so here. A page in another tab that shows something private under that session (a
/// receipt, receipt/ReceiptPage.tsx) listens and stops showing it, and drops any read still out, because the cookies that
/// let it read are gone and nothing else would tell it. A tab never hears its own word, which is what BroadcastChannel
/// does; the tab that signed out clears itself.
///
/// A browser with no BroadcastChannel hears nothing, as before: the page still holds only what it read while signed in,
/// and its next read is refused.

const CHANNEL = "manut-web-session";
const ENDED = "ended";

function channel(): BroadcastChannel | null {
  return typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL) : null;
}

/// Tells every other tab that the sign-in has ended.
export function announceSessionEnded(): void {
  const sender = channel();
  if (!sender) return;
  try {
    // A BroadcastChannel's postMessage takes the message alone and reaches only this origin's tabs; the target origin the rule asks
    // for belongs to window.postMessage, which this is not.
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    sender.postMessage(ENDED);
  } finally {
    sender.close();
  }
}

/// Calls `onEnded` each time another tab says the sign-in has ended, until the returned function is called.
export function onSessionEnded(onEnded: () => void): () => void {
  const receiver = channel();
  if (!receiver) return () => undefined;
  receiver.onmessage = (event: MessageEvent) => {
    if (event.data === ENDED) onEnded();
  };
  return () => {
    receiver.onmessage = null;
    receiver.close();
  };
}
