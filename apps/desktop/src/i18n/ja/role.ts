// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { role as en } from "../en/role";

// AI-translated (item 383p; not yet read by a native speaker); stands beside Run as a machine.
export const role: Record<keyof typeof en, string> = {
  "role.title": "このマシンの用途",
  "role.hint": "ここで選んだ設定は、このマシンに接続するすべてのデバイスに適用されます。遠隔から引き受ける新しい作業を絞り込み、デバイスの権限レベルを超える操作は許可しません。",
  "role.any": "すべて",
  "role.projects": "選択したプロジェクトのみ",
  "role.named": "名前で指定されたときのみ",
  "role.any.hint": "遠隔からの新しい作業は、このマシン上のどのプロジェクトでも開始できます。変更しない限りこれが既定です。",
  "role.projects.hint": "遠隔からの新しい作業は、下でチェックした最大 {n} 件のプロジェクトでのみ開始されます。すでに実行中の作業には影響しません。",
  "role.named.hint": "このマシンはこの選択をペアリング済みデバイスに伝えます。このビルドでは遠隔からの新しい作業の制限は行いません。",
  "role.pick": "このマシンで扱うプロジェクト",
  "role.pick.empty": "このマシンで扱うプロジェクトにチェックを入れてください。選ぶまで遠隔からは何も開始されません。",
  "role.pick.none": "このマシンにはまだプロジェクトがありません。先に Manut AI でプロジェクトを開いてください。",
  "role.pick.max": "最大 {n} 件まで選択できます。別のプロジェクトを選ぶには 1 つ外してください。",
  "role.gone": "{name} はもうこのマシンにありません。",
  "role.allGone": "選んだプロジェクトはこのマシンにもうありません。選び直してください。",
  "role.reading": "このマシンのプロジェクトを読み込んでいます…",
  "role.readFailed": "このマシンのプロジェクトを読み込めませんでした。",
  "role.retry": "再試行",
  "role.failed": "この選択を保存できませんでした。以前の設定のままです。",
};
