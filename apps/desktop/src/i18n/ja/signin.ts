import type { signin as en } from "../en/signin";

export const signin: Record<keyof typeof en, string> = {
  // Practice and Connected in the person's words, one line each: what each means for their work. They are said wherever the
  // person chooses between them (item 231): the first run's Welcome, Settings › General and Settings › Developer's Runtime.
  // The palette's Runtime row only flips the choice, in the titles alone, and is left as it was.
  "signin.practice": "このコンピューターでアプリを試せる、サンプルのワークスペースです。ここでの内容が実際の誰かに届くことはありません。",
  "signin.connected": "あなた自身、またはあなたのビジネスの本物のアカウントです。チームの作業がここに表示され、あなたが承認するまで送信も投稿も支払いもされません。",
  // Settings › General's Sign in group (src/settings/SignInPanel.tsx)
  "signin.group": "サインイン",
  "signin.on": "使用中",
  "signin.noApi": "このコンピューターでは、まだサインインが設定されていません。本物のアカウントで使うには、設定を開き、「開発者」ページで「接続」を選んでください。",
  // Sign-in polite announcement and Sign out ask (item 370, flows/account.md)
  "signin.announced": "サインインしました",
  "signin.signOut.title": "このコンピューターからサインアウトしますか？",
  "signin.signOut.body": "チームはそのまま働き続けます。サインアウトされるのはこのコンピューターだけです。",
  "signin.signOut.builds": "この Mac での Kit のビルドは一時停止します。",
  "signin.signOut.stay": "そのままにする",
  "signin.signOut.signingOut": "サインアウトしています…",
};
