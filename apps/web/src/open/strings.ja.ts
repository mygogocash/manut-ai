import type { OpenStrings } from "./strings";

/// The hand-off page in Japanese: the English meaning, translated. One message serves both a chat that does not exist and one
/// the visitor may not see.
export const ja: OpenStrings = {
  practiceMode: "練習モードです。このページはサンプルデータを使い、何も開きません。",
  tabOpening: (what) => `${what} を開いています`,
  tabMissing: "開けません",
  tabMac: "Mac で開く",
  openingTitle: "Manut AI を開いています…",
  ifNothing: "何も起こらない場合:",
  useBrowser: "代わりにブラウザを使う",
  missingTitle: "開けません",
  missingBody: "このチャットは存在しないか、表示する権限がありません。",
  goToChats: "自分のチャットへ",
  macTitle: "Mac で開く",
  macBody: "ターミナルとローカルのファイルは Mac にあるため、ブラウザでは表示できません。",
};
