import type { awake as en } from "../en/awake";

export const awake: Record<keyof typeof en, string> = {
  "awake.title": "エージェントの作業中はスリープしない",
  "awake.hint": "エージェントが出力している間、チャットのターンが動いている間、ボットが応答している間と、その後1分間はアイドルスリープを止めます。ウィンドウの再読み込み中も続きます。蓋を閉じるとスリープします。",
};
