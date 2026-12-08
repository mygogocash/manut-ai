import { ApiError } from "../../api";
import { errorText } from "./errors";
import { isAuthError } from "./helpers";

/// Connecting a shop's LINE account (LineConnect.tsx; `POST /v1/admin/pilot/line-connections`). The owner hands over three
/// things from LINE Developers Console, and the API asks LINE for the rest with the token.
export const lineConnectWords = {
  /// The workspace page's first tab, where the connection is made. Customers' messages are not shown in the console, so this is all
  /// that is left of what the Messages tab was for.
  tab: "LINE account",
  title: "Connect the workspace's LINE account",
  again: "Connect again",
  againNote: "Connecting again replaces this connection: its webhook URL stops receiving, and its secrets are wiped.",
  help:
    "From LINE Developers Console, in the workspace's Messaging API channel: the Channel ID and the Channel secret on Basic " +
    "settings, and a long-lived channel access token issued on Messaging API. They go straight into the workspace's vault and " +
    "are never shown again.",
  channelId: "Channel ID",
  channelSecret: "Channel secret",
  token: "Channel access token (long-lived)",
  connect: "Connect",
  connecting: "Connecting",
  cancel: "Cancel",
  connected: "LINE is connected.",
  webhookLabel: "Webhook URL",
  webhookHelp:
    "Paste it into LINE Developers Console, Messaging API, Webhook URL, press Verify, and turn on Use webhook. Verify is " +
    "answered only while Messages in is on (Switches).",
  copyWhat: "the webhook URL",
  anotherKey: "Enter another key",
} as const;

/// Why a LINE account was not connected. In every case nothing was stored: the API asks LINE before it keeps anything, and
/// undoes a connection it could not finish.
export function lineConnectErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "line_token_rejected":
        return "LINE did not accept that channel access token. Check it, or issue a new long-lived one, and try again. " +
          "Nothing was saved.";
      case "line_unavailable":
        return "LINE could not be asked which account the token is for. Nothing was saved; try again in a minute.";
      case "invalid_request":
        return "Enter the Channel ID, the Channel secret and the channel access token as LINE shows them. Nothing was saved.";
      case "not_configured":
        return "This API has no public address set (PUBLIC_API_ORIGIN), so it cannot give LINE a webhook URL. Nothing was saved.";
      case "vault_unavailable":
      case "inbound_route_unavailable":
      case "shop_unavailable":
        return "The API could not keep the connection. Nothing was saved; try again.";
    }
  }
  return errorText(error);
}
