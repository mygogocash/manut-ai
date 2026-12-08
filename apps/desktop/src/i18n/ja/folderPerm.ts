import type { folderPerm as en } from "../en/folderPerm";

export const folderPerm: Record<keyof typeof en, string> = {
  "folderPerm.body": "macOS が Manut AI に {folder} フォルダへのアクセスを許可していません。システム設定の「ファイルとフォルダ」でオンにしてから、もう一度お試しください。",
  "folderPerm.open": "システム設定を開く",
  "folderPerm.failed": "ここからはシステム設定を開けませんでした。ご自身で開き、「プライバシーとセキュリティ」を確認してください。",
};
