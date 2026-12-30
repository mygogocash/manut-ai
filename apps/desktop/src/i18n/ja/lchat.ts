import type { lchat as en } from "../en/lchat";

export const lchat: Record<keyof typeof en, string> = {
  "lchat.group": "このパソコンのチャット",
  "lchat.deleteAll": "このパソコンのチャットをすべて削除",
  "lchat.deleteAllHint": "このパソコンに保存されたすべてのチャットファイルと暗号化キーを削除します。元に戻せません。",
  "lchat.signOutNote": "サインアウトしても、このパソコンに保存されたチャットは削除や非表示になりません。削除するまでこのパソコンのアカウントに残ります。",
  "lchat.contextNote": "保存されたチャットは再起動後も残り、最近のメッセージを最大100件（150 KB以内）まで文脈として送信するため、ご自身のAIキーの利用量に含まれます。最初から始めたい場合は新しいチャットを開始してください。",
  "lchat.deleteBtn": "すべて削除",
  "lchat.confirmTitle": "このパソコンのチャットをすべて削除しますか？",
  "lchat.confirmBody": "このパソコンに保存されたチャットファイルと暗号化キーがすべて完全に削除されます。",
  "lchat.confirmYes": "すべて削除する",
  "lchat.confirmCancel": "チャットを残す",
  "lchat.deleting": "削除中…",
  "lchat.deleted": "このパソコンのチャットをすべて削除しました。",
  "lchat.deleteFailed": "このパソコンのチャットを削除できませんでした。もう一度お試しください。",
};
