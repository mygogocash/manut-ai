import type { folderPerm as en } from "../en/folderPerm";

export const folderPerm: Record<keyof typeof en, string> = {
  "folderPerm.body": "macOS 未允许 Manut AI 打开你的 {folder} 文件夹。请在系统设置的“文件和文件夹”中打开，然后再试一次。",
  "folderPerm.open": "打开系统设置",
  "folderPerm.failed": "无法从这里打开系统设置。请自行打开，并查看“隐私与安全性”。",
};
