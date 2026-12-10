import type { member as en } from "../en/member";

export const member: Record<keyof typeof en, string> = {
  "member.back": "マイチームに戻る",
  "member.message": "{name}にメッセージ",
  "member.powers": "{name}にできること",
  "member.powersNote": "{name}がいま働いているとおりの内容です。このページでは権限を変更できません。",
  "member.powersNone": "{name}にはまだ何も登録されていません。",
  "member.jobs": "最近の作業",
  "member.jobsLoading": "作業を読み込んでいます…",
  "member.jobsNone": "{name}はまだ作業をしていません。",
  "member.jobsFailed": "{name}の作業を読み込めませんでした。作業がないという意味ではありません。",
  "member.jobsOlder": "新しい作業だけを読み込んだため、{name}の古い作業が表示されていない場合があります。",
  "member.retry": "もう一度試す",
  "member.why": "理由：{reason}",
};
