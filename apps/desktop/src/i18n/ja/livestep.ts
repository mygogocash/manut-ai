import type { livestep as en } from "../en/livestep";

export const livestep: Record<keyof typeof en, string> = {
  "livestep.kind.check_permissions": "権限を確認しています",
  "livestep.kind.read_message": "お客さまのメッセージを読んでいます",
  "livestep.kind.read_facts": "確認済みの情報を読んでいます",
  "livestep.kind.read_payments": "記録済みの支払いを読んでいます",
  "livestep.kind.read_style": "返信のスタイルを読んでいます",
  "livestep.kind.call_model": "下書きを準備しています",
  "livestep.kind.save_draft": "下書きを保存しています",
  "livestep.kind.save_made": "成果物に保存しています",
  "livestep.kind.ask_approval": "承認をお願いしています",
  "livestep.kind.handoff": "{who}へ引き継いでいます",
  "livestep.kind.ask_member": "{who}に聞いています",
  "livestep.kind.other": "手順を進めています",
  "livestep.part.waiting": "{who}が{what}を終えたら開始します",
  "livestep.part.blocked": "{what}が完了できなかったため停止しました",
  "livestep.part.stopped": "仕事の他の部分と一緒に停止しました",
};
