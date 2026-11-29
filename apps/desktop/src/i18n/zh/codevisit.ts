import type { codevisit as en } from "../en/codevisit";

export const codevisit: Record<keyof typeof en, string> = {
  "codevisit.settings": "代码",
  "codevisit.project": "项目",
  "codevisit.projectHint": "添加这台 Mac 上的文件夹，或新建项目。",
  "codevisit.agent": "代理",
  "codevisit.agentHint": "选择首选代理。这不会启动代理或更改其设置。",
  "codevisit.dialHint": "选择 Kit 在这个项目中可以独自完成多少工作。",
  "codevisit.addFolder": "添加文件夹",
  "codevisit.bring": "导入 Claude Code 和 Codex 的工作",
  "codevisit.later": "以后可以在设置中更改",
  "codevisit.skip": "跳过",
  "codevisit.skipAll": "全部跳过",
  "codevisit.next": "下一步",
  "codevisit.done": "完成",
  "codevisit.needsProject": "添加项目后才能更改级别。在此之前，Kit 每次都会询问。",
  "codevisit.loadFailed": "无法读取代理。没有更改任何内容。",
  "codevisit.retry": "重试",
  "codevisit.noAgents": "没有找到代理。可以在设置 › 提供商中添加。",
  "codevisit.folderFailed": "无法添加文件夹。没有更改任何内容。请重试。",
};
