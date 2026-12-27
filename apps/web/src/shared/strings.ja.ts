import type { SharedStrings } from "./strings";

/// A shared chat's page in Japanese: the English meaning, translated.
export const ja: SharedStrings = {
  locale: "ja-JP",
  practiceMode: "練習モードです。このページはサンプルデータを使っています。",
  loading: "共有されたチャットを読み込んでいます",
  tab: (title) => `${title} · 共有チャット`,
  tag: "共有チャット",
  readOnly: "このチャットのコピーです。読むために共有されています。ここでは変更も返信もできません。",
  until: (date) => `${date} まで共有`,
  cut: "新しいメッセージだけを表示しています。",
  owner: "ワークスペースのオーナー",
  buddy: "Manut",
  gaveTo: (who) => `Manutがこの仕事を${who}に任せました`,
  file: (name) => `ファイル: ${name}`,
  offTitle: "このリンクは無効にされました",
  offBody: "このチャットを共有した人が共有をやめました。",
  expiredTitle: "このリンクは期限切れです",
  expiredBody: "共有されたチャットは 7 日間開けます。",
  missingTitle: "開けません",
  missingBody: "このリンクは使えません。最後までコピーされているか確認してください。",
  errorTitle: "このチャットを読み込めませんでした",
  errorBody: "接続を確認して、もう一度お試しください。",
  retry: "もう一度試す",
  retrying: "もう一度試しています…",
};
