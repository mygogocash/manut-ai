import type { lchat as en } from "../en/lchat";

export const lchat: Record<keyof typeof en, string> = {
  "lchat.group": "这台电脑上的聊天",
  "lchat.deleteAll": "删除这台电脑上的所有聊天",
  "lchat.deleteAllHint": "删除这台电脑上所有已保存的聊天文件及其加密密钥。此操作无法撤销。",
  "lchat.signOutNote": "退出登录不会删除或隐藏保存在这台电脑上的聊天。在您手动删除前，它们会保留在此电脑账户中。",
  "lchat.contextNote": "已保存的聊天在重启后仍会保留，每次发送最多附带 100 条近期消息（150 KB 以内）作为上下文，计入您自己的 AI 密钥用量。如需重新开始，请新建聊天。",
  "lchat.deleteBtn": "删除所有聊天",
  "lchat.confirmTitle": "确定要删除这台电脑上的所有聊天吗？",
  "lchat.confirmBody": "这台电脑上所有已保存的聊天文件及其加密密钥将被永久删除。",
  "lchat.confirmYes": "删除所有聊天",
  "lchat.confirmCancel": "保留聊天",
  "lchat.deleting": "正在删除…",
  "lchat.deleted": "已删除这台电脑上的所有聊天。",
  "lchat.deleteFailed": "无法删除这台电脑上的聊天。请重试。",
};
