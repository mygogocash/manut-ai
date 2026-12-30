import type { livestep as en } from "../en/livestep";

export const livestep: Record<keyof typeof en, string> = {
  "livestep.kind.check_permissions": "正在检查权限",
  "livestep.kind.read_message": "正在读取客户消息",
  "livestep.kind.read_facts": "正在读取已确认的信息",
  "livestep.kind.read_payments": "正在读取已记录的付款",
  "livestep.kind.read_style": "正在读取回复风格",
  "livestep.kind.call_model": "正在准备草稿",
  "livestep.kind.save_draft": "正在保存草稿",
  "livestep.kind.save_made": "正在保存到成果",
  "livestep.kind.ask_approval": "正在请求你的批准",
  "livestep.kind.handoff": "正在转交给 {who}",
  "livestep.kind.ask_member": "正在询问 {who}",
  "livestep.kind.other": "正在处理步骤",
  "livestep.part.waiting": "将在 {who} 完成 {what} 后开始",
  "livestep.part.blocked": "因 {what} 未能完成而已停止",
  "livestep.part.stopped": "已随任务的其他部分一起停止",
};
