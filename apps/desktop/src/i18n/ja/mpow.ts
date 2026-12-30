import type { mpow as en } from "../en/mpow";

export const mpow: Record<keyof typeof en, string> = {
  "mpow.read.route_work": "{name}は作業を適切なメンバーに振り分けられます。",
  "mpow.read.read_orders": "{name}は注文を読めます。",
  "mpow.read.order_status": "{name}は注文の状況を確認できます。",
  "mpow.read.draft_posts": "{name}は投稿を下書きできます。",
  "mpow.read.read_payments": "{name}は支払いを読めます。",
  "mpow.read.check_slips": "{name}は支払いスリップを確認できます。",
  "mpow.read.draft_books": "{name}は帳簿を下書きできます。",

  "mpow.ask.reply_customers": "{name}はお客様に返信する前にあなたに確認します。",
  "mpow.ask.place_orders": "{name}は注文を出す前にあなたに確認します。",
  "mpow.ask.change_orders": "{name}は注文を変更する前にあなたに確認します。",
  "mpow.ask.publish_posts": "{name}は投稿を公開する前にあなたに確認します。",
  "mpow.ask.confirm_payment": "{name}は支払いを確認する前にあなたに確認します。",
  "mpow.ask.send_books": "{name}は帳簿を送る前にあなたに確認します。",
  "mpow.ask.ask_refund": "{name}は返金を依頼する前にあなたに確認します。",
  "mpow.ask.append_books": "{name}は1か月分の帳簿をシートに追記する前にあなたに確認します。",
  "mpow.ask.run_command": "{name}はあなたのコンピューターでコマンドを実行する前にあなたに確認します。",

  "mpow.never.reply_customers": "{name}はお客様に返信しません。",
  "mpow.never.place_orders": "{name}は注文を出しません。",
  "mpow.never.change_orders": "{name}は注文を変更しません。",
  "mpow.never.publish_posts": "{name}は投稿を公開しません。",
  "mpow.never.confirm_payment": "{name}は支払いを確認しません。",
  "mpow.never.send_books": "{name}は帳簿を送りません。",
  "mpow.never.ask_refund": "{name}は返金を依頼しません。",
  "mpow.never.append_books": "{name}は1か月分の帳簿をシートに追記しません。",
  "mpow.never.run_command": "{name}はあなたのコンピューターでコマンドを実行しません。",

  "mpow.groupLabel": "{name}の{power}",
  "mpow.writesNote": "{name}の送信・投稿・支払い・削除を「しない」にすると、実行も確認もしません。「先に確認」に戻すと再び確認します。",
  "mpow.readsNote": "読み取りは自動で行われ、ここに切り替えはありません。",
  "mpow.changedAsk": "{name}は{power}の前に確認するようになりました。",
  "mpow.changedNever": "{name}は{power}を行わないようになりました。",
};
