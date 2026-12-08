import type { history as en } from "../en/history";

export const history: Record<keyof typeof en, string> = {
  "history.find": "履歴を検索",
  "history.findPh": "タイトルとすべてのメッセージを検索",
  "history.reading": "古いチャットを読み込み中…",
  "history.emptyTitle": "まだ履歴はありません",
  "history.emptyText": "Manut やチームとのチャットが、新しい順にここに表示されます。",
  "history.none": "「{q}」に一致するチャットはありません",
  // where a job (the canvas beside the page) and the activity log are opened from
  "history.kind.job": "仕事",
  "history.show": "表示",
  "history.lane.all": "すべて",
  "history.archive": "アーカイブ",
  "history.archiveN": "アーカイブ ({n})",
  "history.pastMore": "取り込んだプロジェクトについて、Claude Code と Codex それぞれの新しいチャット {n} 件を表示しています。",
  "history.pastPartial": "Claude Code または Codex の古いチャットの一部を読み込めなかったため、この検索の対象外です。",
};
