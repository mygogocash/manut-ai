import type { stash as en } from "../en/stash";

export const stash: Record<keyof typeof en, string> = {
  "stash.put": "ホームの上の「下書き」に取っておきました。",
  "stash.failed": "取っておけませんでした · {error}",
  "stash.tooLong": "取っておけませんでした · 長すぎて「下書き」に残せません。短くしてからもう一度お試しください。",
  "stash.missing": "次のファイルは一緒に移せませんでした：{names}",
};
