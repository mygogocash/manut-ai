import type { phone as en } from "../en/phone";

export const phone: Record<keyof typeof en, string> = {
  // The iPhone app's frame (item 330): the same meaning as the English, for when the app follows the phone's language.
  // the top bar and the drawer
  "phone.menu": "メニュー",
  "phone.closeMenu": "メニューを閉じる",
  "phone.newChat": "新しいチャット",
  "phone.manut": "Manut",
  "phone.needsYou": "対応が必要",
  "phone.needsYouCount": "対応が必要、{count} 件待ち",
  "phone.more": "その他",
  "phone.today": "今日",
  "phone.yesterday": "昨日",
  "phone.earlier": "それ以前",
  "phone.onMachine": "{machine} 上",
  "phone.practice": "練習",
  "phone.practiceNote": "練習中です。仮の Mac を使っていて、この電話の外には何も出ません。",
  // the shell (item 336)
  "phone.home": "ホーム",
  "phone.back": "戻る",
  "phone.tabs": "セクション",
  "phone.exitPractice": "終了",
  // Manut's page
  "phone.morning": "おはようございます",
  "phone.afternoon": "こんにちは",
  "phone.evening": "こんばんは",
  "phone.waitingOne": "1 件があなたを待っています。",
  "phone.waitingMany": "{count} 件があなたを待っています。",
  "phone.allClear": "対応が必要なものはありません",
  "phone.allClearBody": "チームが何かをする前に確認するときは、ここに表示されます。",
  "phone.recent": "最近のチャット",
  "phone.greetNamed": "{greeting}、{name}さん",
  "phone.homeAsk": "今日は何に取り組みますか?",
  "phone.deck": "いま",
  "phone.askAnything": "何でも聞いてください",
  "phone.cannotStart": "この iPhone では見ることと返答はできますが、チャットはまだ始められません。",
  // the chat
  "phone.boxLocked": "メッセージは Mac から送ってください。この電話では見ることと答えることができます。",
  "phone.showAll": "すべて表示",
  "phone.showLess": "折りたたむ",
  "phone.backOnline": "オンラインに戻りました。",
  "phone.sending": "送信中",
  "phone.queued": "順番待ち",
  "phone.notSent": "送信できませんでした",
  "phone.tryAgain": "もう一度",
  // the approval's sheet
  "phone.answerLater": "あとで答える",
};
