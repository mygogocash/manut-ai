import type { daemon as en } from "../en/daemon";

export const daemon: Record<keyof typeof en, string> = {
  // the card for a terminal helper that cannot reach Apple's certificate service (item 153i, src/terminal/HelperCard.tsx)
  "daemon.degraded.title": "以前に開始したターミナルは Apple の証明書サービスに接続できません",
  "daemon.degraded.body": "その中では gh や Codex などのツールが証明書の確認に失敗します。新しいターミナルはアプリ内で動くので問題なく使えます。「再起動」を押さない限り、何も終了しません。",
  "daemon.degraded.ends": "再起動すると、そこで実行中のプログラムが今すぐ終了し、画面の内容は失われます。その後、新しいターミナルは新しいヘルパーで始まります。",
  "daemon.degraded.restart.one": "このターミナルを再起動",
  "daemon.degraded.restart.many": "これら {n} 個のターミナルを再起動",
  "daemon.degraded.busy": "再起動しています...",
  "daemon.degraded.done": "{n} 個を終了しました。新しいターミナルは新しいヘルパーで始まります。",
  "daemon.degraded.changed": "数が {n} に変わったため、何も終了していません。ボタンに新しい数が表示されています。",
  "daemon.degraded.left": "{n} 個が時間内に終了せず、まだ動いています。ほかは何も変更していません。",
  "daemon.degraded.failed": "ヘルパーを再起動できませんでした。まだ動いているターミナルがあれば、ここに表示されます。",
};
