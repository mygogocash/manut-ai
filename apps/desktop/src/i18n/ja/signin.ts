import type { signin as en } from "../en/signin";

export const signin: Record<keyof typeof en, string> = {
  // Practice and Connected in an owner's words, one line each: what each means for the shop. They are said wherever the person
  // chooses between them (item 231): the first run's Welcome, Settings › General and Settings › Developer's Runtime. The
  // palette's Runtime row only flips the choice, in the titles alone, and is left as it was.
  "signin.practice": "このコンピューターでアプリを試せる、サンプルのお店です。ここでの内容が本物のお客さまに届くことはありません。",
  "signin.connected": "あなたの本物のお店です。チームがお店のためにした作業がここに表示され、あなたが承認するまで送信も投稿も支払いもされません。",
  // Settings › General's Sign in group (src/settings/SignInPanel.tsx)
  "signin.group": "サインイン",
  "signin.on": "使用中",
  "signin.noApi": "このコンピューターでは、まだサインインが設定されていません。本物のお店で使うには、設定 › 開発者 で「接続」を選んでください。",
};
