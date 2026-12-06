import type { mode as en } from "../en/mode";

export const mode: Record<keyof typeof en, string> = {
  "mode.practice": "練習モード",
  "mode.connected": "{host} に接続中",
  "mode.connecting": "{host} に接続しています…",
  "mode.signedOut": "{host} からサインアウトしました。続けるには、もう一度サインインしてください。",
  "mode.offline": "オフラインです。インターネットの接続を確認して、もう一度お試しください。",
  "mode.unavailable": "{host} から応答がありません。しばらくしてからもう一度お試しください。",
  "mode.cachedOffline": "オフライン。{time} 時点の内容を表示しています",
  "mode.cachedUnavailable": "応答なし。{time} 時点の内容を表示しています",
  "mode.oldOffline": "オフライン。保存したコピーは7日より古いため表示しません",
  "mode.oldUnavailable": "応答なし。保存したコピーは7日より古いため表示しません",
  "mode.unkeptOffline": "オフライン。このコンピューターはまだコピーを保存できないため、表示できる内容がありません",
  "mode.unkeptUnavailable": "応答なし。このコンピューターはまだコピーを保存できないため、表示できる内容がありません",
  "mode.open": "接続の設定",
};
