// A machine's work forms (send a message, start a chat, revoke a device, a picture in a reply) are shared with the iPhone
// app's frame and live in @manut/mobile-ui (item 335b, packages/mobile-ui/src/mac/MachineWork.tsx). They keep their names
// here, for what imports them from this folder.
export { MachineActions, NewThread, OperationNote, Picture, SendMessage } from "@manut/mobile-ui";
