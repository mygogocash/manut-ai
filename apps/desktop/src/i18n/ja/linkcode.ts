import type { linkcode as en } from "../en/linkcode";

export const linkcode: Record<keyof typeof en, string> = {
  // Settings › People › ワークスペースをアカウントにつなぐ (src/pages/OwnerCodePane.tsx)
  "linkcode.title": "ワークスペースをアカウントにつなぐ",
  "linkcode.lead": "Manut AI は、1回だけ使えるコードでワークスペースをあなたのアカウントにつなぎます。ここでコードを受け取り、ワークスペースを担当している Manut AI の人に送ってください。",
  "linkcode.leadMore": "Manut AI にほかのワークスペースもありますか？同じように、1回だけ使えるコードでアカウントにつながります。ここでコードを受け取り、そのワークスペースを担当している Manut AI の人に送ってください。",
  "linkcode.whyEmail": "メールでサインインしていますが、このメールのサインインには、まだワークスペースがつながっていません。サインインの方法ごとにアカウントは別なので、別の方法（たとえば Apple）につながっているワークスペースは、ここには表示されません。",
  "linkcode.button": "コードを受け取る",
  "linkcode.asking": "コードを受け取っています…",
  "linkcode.practice": "練習：このコードは見本です。何にもつながらず、何も送られません。",
  "linkcode.codeLabel": "あなたのコード",
  "linkcode.ends": "1回だけ使えます。{time} に終わります。",
  "linkcode.left.many": "あと{n}分",
  "linkcode.left.soon": "あと1分もありません",
  "linkcode.send": "あなたと Manut AI の LINE チャットで送るか、通話で読み上げてください。ほかの場所には送らないでください。",
  "linkcode.again": "新しいコードを受け取る",
  "linkcode.done": "完了",
  "linkcode.ended": "このコードは終わりました。まだワークスペースをつなぐ必要があれば、新しいコードを受け取ってください。",
  "linkcode.fail.unavailable": "コードを作れませんでした。1分ほど待って、もう一度お試しください。",
  "linkcode.failed": "うまくいきませんでした。もう一度お試しください。",
};
