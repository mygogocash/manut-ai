import type { local as en } from "../en/local";
export const local: Record<keyof typeof en, string> = {
  "local.title": "ローカルネットワークでこのマシンに接続",
  "local.off": "オフ。このネットワークに開いている接続口はありません。",
  "local.starting": "このネットワークに接続口を開いています。",
  "local.on": "オン。ペアリング済みのデスクトップは {addresses} でこのマシンに接続できます。",
  "local.failed": "開けませんでした。このマシンにプライベートネットワークのアドレスがあることを確認して、もう一度お試しください。",
  "local.consent.title": "このネットワークに接続口を開きますか？",
  "local.consent.network": "このネットワーク上の誰もがこのマシンへの接続を試みることができます。応答するのはペアリングしたデバイスだけです。お客様が使う Wi-Fi ではオンにしないでください。",
  "local.consent.boundary": "使うのは Manut AI のデスクトップアプリだけで、ウェブページは使いません。ペアリング、各デバイスにできること、回答のたびに必要なキーはリレーの場合と同じです。このマシンがネットワーク上に告知されることはなく、オフにするとすべての接続が閉じられます。同じネットワーク上のマシンには Tailscale を推奨します。",
  "local.consent.cancel": "キャンセル",
  "local.consent.accept": "同意してオンにする",
};
