import type { clink as en } from "../en/clink";

export const clink: Record<keyof typeof en, string> = {
  // a link to one chat (item 331b, manut://chat/<workspace>/<chat>)
  "clink.copy": "リンクをコピー",
  "clink.copied": "リンクをコピーしました。このチャットをすでに見られる人だけが開けます。",
  "clink.copyFailed": "リンクをコピーできませんでした",
  "clink.notHere": "このチャットはこのアプリにありません。この Mac がサインインしていないワークスペースのチャットかもしれません。",
  "clink.notHereNoBrowser": "このチャットはこのアプリにありません。ブラウザでリンクを開くと、そこで見られます。",
  "clink.browser": "ブラウザで開く",
};
