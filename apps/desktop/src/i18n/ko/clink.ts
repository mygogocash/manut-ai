import type { clink as en } from "../en/clink";

export const clink: Record<keyof typeof en, string> = {
  // a link to one chat (item 331b, manut://chat/<workspace>/<chat>)
  "clink.copy": "링크 복사",
  "clink.copied": "링크를 복사했습니다. 이 채팅을 이미 볼 수 있는 사람만 열 수 있습니다.",
  "clink.copyFailed": "링크를 복사하지 못했습니다",
  "clink.notHere": "이 채팅은 이 앱에 없습니다. 이 Mac이 로그인하지 않은 워크스페이스의 채팅일 수 있습니다.",
  "clink.notHereNoBrowser": "이 채팅은 이 앱에 없습니다. 브라우저에서 링크를 열면 거기서 볼 수 있습니다.",
  "clink.browser": "브라우저에서 열기",
};
