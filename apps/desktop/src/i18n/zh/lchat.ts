import type { lchat as en } from "../en/lchat";

export const lchat: Record<keyof typeof en, string> = {
  "lchat.group": "这台电脑上的对话",
  "lchat.deleteAll": "删除这台电脑上的所有对话",
  "lchat.deleteAllHint": "删除这台电脑上所有已保存的对话文件及其加密密钥。此操作无法撤销。",
  "lchat.deleteBtn": "删除所有对话",
  "lchat.confirmTitle": "确定要删除这台电脑上的所有对话吗？",
  "lchat.confirmBody": "这台电脑上所有已保存的对话文件及其加密密钥将被永久删除。",
  "lchat.confirmYes": "删除所有对话",
  "lchat.confirmCancel": "保留对话",
  "lchat.deleting": "正在删除…",
  "lchat.deleted": "已删除这台电脑上的所有对话。",
  "lchat.deleteFailed": "无法删除这台电脑上的对话。请重试。",
};
