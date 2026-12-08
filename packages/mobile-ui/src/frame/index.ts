// The phone's chat frame (item 330), apart from the package's main entry so that only a host that draws the frame takes its
// stylesheet and the team's faces: the web's Your Mac tab imports the cards and words from "@manut/mobile-ui" and none of this.
export { BareFrame, PhoneFrame, SETTLE_MS, type FrameProps } from "./PhoneFrame";
export { RemoveChatSheet, type RemoveChatSheetProps } from "./RemoveChatSheet";
export { ShareChatSheet, type ShareChatSheetProps, type SharePhase } from "./ShareChatSheet";
export { TABLET } from "./hooks";
