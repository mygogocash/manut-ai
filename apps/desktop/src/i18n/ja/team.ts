import type { team as en } from "../en/team";

export const team: Record<keyof typeof en, string> = {
  "team.stuck": "完了できませんでした",
  "team.emptyTitle": "まだチームがいません",
  "team.emptyText": "アプリが Manut とチームにつながると、ここに表示されます。",
  // Pause everyone, on the Team page (src/pages/TeamPage.tsx)
  "team.paused": "一時停止中",
  // a member's line on the Team page: what they are doing, what waits for them, or why they are not at work
  "team.line.working": "いま作業中",
  "team.line.pausedSince": "{since}から一時停止中。新しい作業は始めません。",
  "team.line.paused": "一時停止中。新しい作業は始めません。",
  "team.line.stuck": "前回の仕事が途中で止まりました。",
  "team.line.idleLast": "いまはやることがありません。最後の仕事：{when}。",
  "team.line.idle": "いまはやることがありません。",
  "team.members.addTitle": "チームに追加",
  "team.members.addLead": "最初から追加されているメンバーはいません。あなたの仕事に必要なメンバーを追加し、いつでも外せます。公開、費用がかかること、取り消せないことの前には、どのメンバーも先に確認します。",
  "team.members.add": "{name}を追加",
  "team.members.added": "{name}がチームに加わりました。",
  "team.members.remove": "チームから外す",
  "team.members.removeQ": "{name}をチームから外しますか？",
  "team.members.removeBody": "{name}はあなたのための仕事をやめます。ルーティンは残り、{name}をもう一度追加するまで実行をスキップします。これまでの仕事は削除されません。",
  "team.members.removeYes": "{name}を外す",
  "team.members.keep": "{name}を残す",
  "team.members.removed": "{name}をチームから外しました。",
  "team.members.alreadyOn": "このメンバーはすでにチームにいます。",
  "team.members.notOn": "このメンバーはもうチームにいません。",
  "team.members.expired": "確認の時間が過ぎました。もう一度外す操作をしてください。",
};
