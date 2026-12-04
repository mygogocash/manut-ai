import type { editor as en } from "../en/editor";

export const editor: Record<keyof typeof en, string> = {
  "editor.open": "在 {name} 中打开",
  "editor.openAny": "在编辑器中打开",
  "editor.openProject": "在 {name} 中打开项目",
  "editor.openSession": "在 {name} 中打开此会话的文件夹",
  "editor.project.title": "Editor for one project",
  "editor.project.hint": "A project can open in an editor of its own. Where it says as all projects, it follows the choice above. Kept on this Mac only.",
  "editor.project.pick": "Project",
  "editor.project.none": "No projects yet: they come from your coding chats.",
  "editor.project.asAll": "As all projects ({value})",
  "editor.project.full": "This Mac could not keep that choice. It keeps the own editors of at most 100 projects, and its storage may be full or blocked.",
  "editor.title": "编辑器",
  "editor.hint": "“在编辑器中打开”用来打开文件夹的应用。自动会使用这台电脑上找到的第一个，顺序为：Visual Studio Code、Cursor、Windsurf、Zed、Xcode（仅 Mac）。",
  "editor.auto": "自动",
  "editor.none": "这台电脑上没有找到编辑器，所以不提供“在编辑器中打开”。会查找 Visual Studio Code、Cursor、Windsurf、Zed 和 Xcode（仅 Mac）。",
  "editor.gone": "这台电脑上没有找到 {name}，所以使用找到的第一个编辑器。",
  "editor.fail.gone": "文件夹已不存在，所以没有打开。",
  "editor.fail.folder": "这不是文件夹，所以没有打开。",
  "editor.fail.missing": "这台电脑上没有找到编辑器，所以什么也没有打开。",
  "editor.fail.other": "编辑器没有打开。没有改动任何内容。",
};
