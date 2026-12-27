import type { lchat as en } from "../en/lchat";

export const lchat: Record<keyof typeof en, string> = {
  "lchat.group": "这台电脑上的聊天",
  "lchat.deleteAll": "删除这台电脑上的所有聊天",
  "lchat.deleteAllHint": "删除这台电脑上所有已保存的聊天文件及其加密密钥。此操作无法撤销。",
  "lchat.deleteBtn": "删除所有聊天",
  "lchat.confirmTitle": "确定要删除这台电脑上的所有聊天吗？",
  "lchat.confirmBody": "这台电脑上所有已保存的聊天文件及其加密密钥将被永久删除。",
  "lchat.confirmYes": "删除所有聊天",
  "lchat.confirmCancel": "保留聊天",
  "lchat.deleting": "正在删除…",
  "lchat.deleted": "已删除这台电脑上的所有聊天。",
  "lchat.deleteFailed": "无法删除这台电脑上的聊天。请重试。",
};
