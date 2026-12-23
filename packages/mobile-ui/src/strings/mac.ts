// Every word of the Mac pages a phone shows: the Your Mac tab of the owner's web app (`/app/`) and the iPhone app's frame
// read the same table. It came from apps/web/src/app/strings.ts (item 335b), whose `AppStrings` still holds it as `mac`,
// so both hosts import it from this package. English for now, as that table is; the rules for its words are that file's.
import type { AttachWords } from "../chat/Attach";

/// Every word of the Your Mac tab. A phone pairs with the person's Mac by its code, then watches the Mac's chats and
/// answers their asks. The approval card's own words are the Mac's ("Approve", "Not now", "Approval needed", "in {cwd}",
/// "Start working on this plan?", apps/desktop/src/i18n/en.ts), so an ask reads the same on both.
export const machineManagementWords = {
  "machines.manage.details": "Details",
  "machines.manage.narrow": "Narrow this connection",
  "machines.manage.level": "Level",
  "machines.manage.watch": "Watch",
  "machines.manage.answer": "Answer",
  "machines.manage.work": "Work",
  "machines.manage.manage": "Work and Manage",
  "machines.manage.terminal": "Work and Terminal",
  "machines.manage.both": "Work, Terminal and Manage",
  "machines.manage.apply": "Apply level",
  "machines.manage.connections": "Connections",
  "machines.manage.lastSeen": "Last seen: {at}",
  "machines.manage.neverSeen": "Not seen yet",
  "machines.manage.version": "Version: {version}; newest: {newest}",
  "machines.manage.unknown": "Not reported",
  "machines.manage.room": "{working} of {cap} agents; {waiting} waiting; {asks} asks waiting",
  "machines.manage.disk": "Disk: {level}; {free} GB free",
  "machines.manage.disk.ok": "OK",
  "machines.manage.disk.low": "Low",
  "machines.manage.disk.critical": "Critical",
  "machines.manage.awake": "Keep awake: {state}",
  "machines.manage.on": "On",
  "machines.manage.off": "Off",
  "machines.manage.tailscale": "Tailscale: {state}",
  "machines.manage.tailscale.off": "Off",
  "machines.manage.tailscale.starting": "Starting",
  "machines.manage.tailscale.on": "On",
  "machines.manage.tailscale.failed": "Failed",
  "machines.manage.roads": "Roads on: {roads}",
  "machines.manage.road": "Road in use: {road}",
  "machines.manage.relay": "Relay",
  "machines.manage.tailnet": "Tailscale",
  "machines.manage.none": "None",
  "machines.manage.agents": "Agents: {agents}",
  "machines.manage.agent": "{name}: installed {installed}, enabled {enabled}, signed in {signedIn}",
  "machines.manage.signOut": "After a loss, sign out at these providers: {agents}. This is what the machine last reported.",
  "machines.manage.pair": "Pair a device from afar",
  "machines.manage.pairHelp": "Open this code on the new device. Type its four digits here, pick its level, then answer your passkey. A wrong or late code ends this pairing.",
  "machines.manage.pairState": "Pairing: {state}",
  "machines.manage.digits": "New device’s four digits",
  "machines.manage.allow": "Pair this device",
  "machines.manage.failed": "The machine did not confirm this request. Check its state before trying again.",
  "machines.manage.preference": "Use this machine",
  "machines.manage.prefer": "Prefer",
  "machines.manage.normal": "Normal",
  "machines.manage.less": "Less often",
  "machines.manage.manual": "Manual only",
  "machines.manage.updateAll": "Update all",
  "machines.manage.updateBody": "Each included machine checks its own signed feed and restarts when no turn runs and no ask waits. It waits up to a day, then expires if still busy. Nothing resumes by itself after the restart.",
  "machines.manage.updateRow": "{name}: {current} → {newest}; {working} lanes working; {result}",
  "machines.manage.restart": "Will restart",
  "machines.manage.skip.offline": "Skipped: offline",
  "machines.manage.skip.manual": "Skipped: Manual only",
  "machines.manage.skip.level": "Skipped: Manage required",
  "machines.manage.skip.unsupported": "Skipped: this version does not serve update",
  "machines.manage.skip.current": "Skipped: no update reported",
  "machines.manage.turns": "Now stops these turns first: {turns}",
  "machines.manage.whenIdle": "When idle",
  "machines.manage.now": "Now, stop named turns first",
  "machines.manage.updateAsked": "Update requested; the next status will show the result.",
  "machines.manage.updateState": "Update: {state}",
  "machines.manage.update.idle": "No update queued",
  "machines.manage.update.waiting": "Waiting for idle",
  "machines.manage.update.installing": "Installing",
  "machines.manage.update.failed": "Did not update",
  "machines.manage.reason.check_failed": "Could not check the signed feed.",
  "machines.manage.reason.install_failed": "Could not install the signed update or restart.",
  "machines.manage.reason.expired": "Did not become idle within a day. Request the update again.",
  "machines.manage.reason.level": "Manage permission was removed.",
  "machines.manage.reason.not_taken": "The connection changed. Request the update again.",
  "machines.manage.reason.unknown": "The update did not finish. Check the machine before trying again.",
  "machines.manage.permission": "Manage {name}",
  "machines.manage.currentLevel": "This connection: {level}",
  "machines.manage.pair.idle": "No pairing open",
  "machines.manage.pair.showing": "Open the code on the new device",
  "machines.manage.pair.checking": "Checking the new device",
  "machines.manage.pair.code": "Type the new device’s four digits",
  "machines.manage.pair.finishing": "Waiting for the new device’s passkey",
  "machines.manage.pair.paired": "Device paired",
  "machines.manage.pair.failed": "Pairing ended; request a new code",
  // What the machine is kept for, changed from afar (item 278g). The browser's own passkey prompt names nothing of what it signs, so the new
  // role is said here, on the page, right before the button that asks for the passkey.
  "machines.manage.role": "What this machine is for",
  "machines.manage.role.now": "Now: {role}",
  "machines.manage.role.any": "Anything",
  "machines.manage.role.projects": "These projects only",
  "machines.manage.role.named": "Only when picked by name",
  "machines.manage.role.say.any": "Takes any project",
  "machines.manage.role.say.named": "Only when picked by name",
  "machines.manage.role.say.projects": "Kept for {names}",
  "machines.manage.role.say.none": "Kept for projects it does not list now",
  "machines.manage.role.next": "Your passkey is asked to change it to: {role}",
  "machines.manage.role.max": "At most {n} projects. Untick one to choose another.",
  "machines.manage.role.apply": "Change what it is for",
  "machines.manage.role.done": "Changed. Every device that reaches this machine now sees the new choice."
};

// The preview from a machine (item 108g). The machine's own window title is the desktop's words, in its language, so none of
// that is here: only what this page says about the picture it shows.
export const previewWords = {
  "open": "View preview",
  "port": "Preview port on the machine",
  "failed": "The preview could not open. Check that its preview server is running on this machine.",
  "unavailable": "The machine could not take a preview picture. Close this view and try again after updating the machine.",
  "idle": "The preview closed after 15 minutes without use. Open it again to keep looking.",
  "loading": "Waiting for a preview picture...",
  "picture": "Preview picture from the machine",
  "take": "Take control",
  "held": "You are holding control. Click the picture or send typing.",
  "hold": "Hold Take control while clicking or sending typing. Release to stop.",
  "text": "Typing for the preview",
  "send": "Send typing",
  "close": "Close preview"
};

/// A machine's phone simulators (item 110, docs/phone-simulators.md): listed, started and shut down with Work, and shown
/// on 108g's picture screen. Erasing one stays on the machine.
export const simWords = {
  "title": "Phone simulators",
  "help": "The iPhone simulators and Android virtual devices on this machine. Starting one and seeing its screen need your passkey; erasing one is done on the machine itself.",
  "open": "Show phone simulators",
  "close": "Hide phone simulators",
  "loading": "Asking the machine for its simulators...",
  "failed": "The machine did not list its simulators. Try again.",
  "none": "This machine has no phone simulators. It needs Xcode or Android Studio.",
  "iosFailed": "Xcode is on the machine but did not list its simulators.",
  "androidFailed": "Android Studio is on the machine but did not list its virtual devices.",
  "empty": "The machine has no simulators yet.",
  "off": "Off",
  "starting": "Starting",
  "on": "On",
  "stopping": "Stopping",
  "busy": "Busy",
  "start": "Start",
  "stop": "Shut down",
  "show": "Show screen",
  "closeScreen": "Close screen",
  "screenOnly": "An iPhone simulator shows its screen only. Taps and typing work on an Android device.",
  "ascii": "Only English letters, digits and punctuation can be typed into an Android device from here.",
  "tooLong": "Up to seven %s can be typed into an Android device in one go. Send the rest separately.",
  "openFailed": "The simulator's screen could not open. Check that it is on, then try again."
};

/// A remote lane's files (item 278h, docs/multi-machine.md, part 15): listed with Work, and a file opened with the session's
/// passkey. With Terminal as well a whole text file opens in the editor (item 278j), whose words below are the desktop's own,
/// letter for letter (`apps/desktop/src/i18n/en/files.ts` and `machines.ts`; `apps/web/test/files.test.tsx` holds them to it).
export const fileWords = {
  "title": "Files",
  "help": "This lane's files on the machine. Opening or saving a file may ask for your passkey first.",
  "open": "Show files",
  "close": "Hide files",
  "refresh": "List again",
  "loading": "Asking the machine for this lane's files...",
  "empty": "This lane has no files.",
  "cut": "The file list was cut short, so some files are not in it.",
  "find": "Find a file by name",
  "noMatch": "No listed file matches.",
  "more": (left: number) => `Show more files (${left} left)`,
  "reading": "Reading the file...",
  "back": "Back to the files",
  "readOnly": "Read only",
  "fileCut": "This file was cut short. The rest is only on the machine.",
  "binary": "This file is not text or a picture, so it is not shown here.",
  "editSource": "File source",
  "save": "Save",
  "saving": "Saving…",
  "keepEditing": "Keep editing",
  "overwrite": "Overwrite",
  "discard": "Discard changes",
  "notEditable": "Edit is available for complete, unmasked text files up to 256 KiB. Open other files in your editor.",
  "loadingEditor": "Loading editor…",
  "copy": "Copy",
  "lookAgain": "Look again",
  "looking": "Looking at the file again...",
  "draftsHelp": "Your edits stay here until you save, copy or discard them, or forget this machine.",
  "needsTerminal": (machine: string) => `Saving on ${machine} needs Terminal for this device. Change it at the machine or from a device with Manage.`,
  "notSaved": (machine: string) => `Not saved on ${machine}`,
  "load": (machine: string) => `Load from ${machine}`,
  "unknown": (machine: string) => `Not known whether this was saved on ${machine}. Look again when it is back.`,
  "foundEdits": (machine: string) => `${machine} has your edits.`,
  "foundOpened": (machine: string) => `Your edits are not on ${machine}.`,
  "foundChanged": (machine: string) => `This file changed on ${machine} since you opened it. Your edits are still here. Keep editing, load the file from ${machine} (replacing your edits), or overwrite it.`,
  "conflict": (machine: string) => `This file changed on ${machine} since you opened it. Your edits are still here. Keep editing, load the file from ${machine} (replacing your edits), or overwrite the version just checked.`,
  "laneGone": (machine: string) => `That lane is no longer on ${machine}. Your edits are still here to copy.`,
  "drafts": (machine: string) => `Edits not saved on ${machine}`
};

/// Open on that machine, in an editor there (items 278o and 278p; docs/multi-machine.md, part 15): the page's small card on
/// the shared client's `openInEditor`, for either an open coding chat's lane or a project the machine listed. The machine's
/// own screen shows the editor, so the words say where it opened.
export const editorWords = {
  "title": (machine: string) => `Open on ${machine} in an editor`,
  "help": (machine: string) => `Opens this lane's folder on ${machine}'s own screen, for someone at that machine. It asks for your passkey each time.`,
  "projectHelp": (machine: string) => `Opens a listed project's folder on ${machine}'s own screen, for someone at that machine. It asks for your passkey each time.`,
  "project": "Project",
  "editor": "Editor",
  "open": "Open",
  "opened": (editor: string, machine: string) => `Opened in ${editor} on ${machine}'s screen.`
};

/// The + sheet's words (item 343, chat/Attach.tsx), one table for every chat that takes a text file: the workspace's chat with
/// Manut (the web app's `companion.attach`) and a coding chat on a Mac that lists `send_file` (item 343b).
export const attachEn: AttachWords = {
  attach: "Attach a text file",
  title: "Attach to your next message",
  chooseFile: "Choose a text file",
  pasteLabel: "Or paste text",
  nameLabel: "Name it (optional)",
  addPasted: "Attach the text",
  cancel: "Cancel",
  textOnly: "Text files only for now: pictures and other files can't be sent yet.",
  remove: (name) => `Remove ${name}`,
  chars: (count) => `${count.toLocaleString("en-GB")} characters`,
  why: {
    binary: "Only a text file can be attached. Pictures and other files can't be sent yet.",
    too_long: "That's more than 20,000 characters. Attach a shorter part.",
    empty: "There's nothing in it to attach.",
    bad_name: "That name can't be used. Use up to 120 characters on one line, with no double quotes.",
  },
};

/// An approval card's plain sentence (item 309c): the Mac tells the phone which of its card's sentences it says
/// (`ApprovalAsk.plain`), and the phone says it in these words. They are the Mac's own (`card.plain.*` in
/// apps/desktop/src/i18n/<lang>/card.ts), so an ask reads the same on both. The tab draws English, as the rest of its table
/// does; the other three are here so a phone in another language says the sentence the Mac's card says in it, the day the tab
/// takes a language.
export type PlainWords = {
  run: string;
  change: (file: string) => string;
  changeN: (n: number) => string;
  changeAny: string;
  delete: (file: string) => string;
  deleteN: (n: number) => string;
  deleteAny: string;
  read: (file: string) => string;
  readN: (n: number) => string;
  readAny: string;
  fetch: string;
  tool: (tool: string) => string;
};

export const plainWords: Record<"en" | "th" | "ja" | "ko" | "zh", PlainWords> = {
  en: {
    run: "Run a command on this Mac?",
    change: (file) => `Change the file ${file}?`,
    changeN: (n) => `Change ${n} files?`,
    changeAny: "Change files on this Mac?",
    delete: (file) => `Delete the file ${file}?`,
    deleteN: (n) => `Delete ${n} files?`,
    deleteAny: "Delete files on this Mac?",
    read: (file) => `Read the file ${file}?`,
    readN: (n) => `Read ${n} files?`,
    readAny: "Read files on this Mac?",
    fetch: "Open a page on the web?",
    tool: (tool) => `Use the tool ${tool}?`,
  },
  th: {
    run: "รันคำสั่งบน Mac เครื่องนี้?",
    change: (file) => `แก้ไฟล์ ${file}?`,
    changeN: (n) => `แก้ ${n} ไฟล์?`,
    changeAny: "แก้ไฟล์บน Mac เครื่องนี้?",
    delete: (file) => `ลบไฟล์ ${file}?`,
    deleteN: (n) => `ลบ ${n} ไฟล์?`,
    deleteAny: "ลบไฟล์บน Mac เครื่องนี้?",
    read: (file) => `อ่านไฟล์ ${file}?`,
    readN: (n) => `อ่าน ${n} ไฟล์?`,
    readAny: "อ่านไฟล์บน Mac เครื่องนี้?",
    fetch: "เปิดหน้าเว็บบนอินเทอร์เน็ต?",
    tool: (tool) => `ใช้เครื่องมือ ${tool}?`,
  },
  ja: {
    run: "この Mac でコマンドを実行しますか？",
    change: (file) => `ファイル ${file} を変更しますか？`,
    changeN: (n) => `${n} 個のファイルを変更しますか？`,
    changeAny: "この Mac のファイルを変更しますか？",
    delete: (file) => `ファイル ${file} を削除しますか？`,
    deleteN: (n) => `${n} 個のファイルを削除しますか？`,
    deleteAny: "この Mac のファイルを削除しますか？",
    read: (file) => `ファイル ${file} を読みますか？`,
    readN: (n) => `${n} 個のファイルを読みますか？`,
    readAny: "この Mac のファイルを読みますか？",
    fetch: "Web のページを開きますか？",
    tool: (tool) => `ツール ${tool} を使いますか？`,
  },
  ko: {
    run: "이 Mac에서 명령을 실행할까요?",
    change: (file) => `${file} 파일을 바꿀까요?`,
    changeN: (n) => `파일 ${n}개를 바꿀까요?`,
    changeAny: "이 Mac의 파일을 바꿀까요?",
    delete: (file) => `${file} 파일을 삭제할까요?`,
    deleteN: (n) => `파일 ${n}개를 삭제할까요?`,
    deleteAny: "이 Mac의 파일을 삭제할까요?",
    read: (file) => `${file} 파일을 읽을까요?`,
    readN: (n) => `파일 ${n}개를 읽을까요?`,
    readAny: "이 Mac의 파일을 읽을까요?",
    fetch: "웹 페이지를 열까요?",
    tool: (tool) => `${tool} 도구를 사용할까요?`,
  },
  zh: {
    run: "在这台 Mac 上运行一条命令？",
    change: (file) => `修改文件 ${file}？`,
    changeN: (n) => `修改 ${n} 个文件？`,
    changeAny: "修改这台 Mac 上的文件？",
    delete: (file) => `删除文件 ${file}？`,
    deleteN: (n) => `删除 ${n} 个文件？`,
    deleteAny: "删除这台 Mac 上的文件？",
    read: (file) => `读取文件 ${file}？`,
    readN: (n) => `读取 ${n} 个文件？`,
    readAny: "读取这台 Mac 上的文件？",
    fetch: "打开一个网页？",
    tool: (tool) => `使用工具 ${tool}？`,
  },
};

export type MacStrings = {
  plain: PlainWords;
  preview: typeof previewWords;
  sims: typeof simWords;
  files: typeof fileWords;
  editor: typeof editorWords;
  terminalTitle: (machine: string) => string;
  terminalHelp: (machine: string) => string;
  terminalOpen: string;
  terminalOpening: string;
  terminalClose: string;
  terminalClosed: string;
  terminalFailed: string;
  terminalInputFailed: string;
  terminalFolder: string;
  terminalHome: string;
  terminalInput: string;
  management: typeof machineManagementWords;
  title: string;
  pairMachine: string;
  machine: string;
  machineList: string;
  newThread: string;
  project: string;
  agent: string;
  chooseAgent: string;
  freest: string;
  noMachine: string;
  noMachineRole: (names: string) => string;
  roleChanged: (name: string) => string;
  chipKept: (named: string) => string;
  roleOption: (name: string, role: string) => string;
  roleNamed: string;
  roleProjects: (names: string) => string;
  roleProjectsNone: string;
  noRoom: string;
  pickChanged: string;
  start: string;
  startFailed: string;
  threadTitle: string;
  firstMessage: string;
  model: string;
  effort: string;
  machineDefault: string;
  messageLabel: string;
  sendMessage: string;
  pictureFailed: string;
  revoke: string;
  revokeDevice: string;
  revokeBody: string;
  revokeConfirm: string;
  actionDone: string;
  actionUnknown: string;
  chooseProject: string;
  revokeEverywhere: string;
  revokeEverywhereBody: string;
  revokeEverywhereConfirm: string;
  revokeEverywhereAsked: (asked: number, missed: number) => string;
  online: string;
  rowConnecting: string;
  chooseMachine: string;
  chipAgent: string;
  notSeen: string;
  loadFailed: string;
  machineNumber: (n: number) => string;
  freestNamed: (name: string) => string;
  projectOn: (project: string, machine: string) => string;
  lastSeen: (when: string) => string;
  machineLoad: (working: number, waiting: number, asks: number) => string;
  showPicture: (name: string) => string;
  checking: string;
  unavailableTitle: string;
  unavailableBody: string;

  scanTitle: string;
  scanBody: string;
  scan: string;
  scanning: string;
  cancelScan: string;
  noScanner: string;
  cameraRefused: string;
  scanNotCode: string;
  pasteLabel: string;
  pasteHelp: string;
  pasteFirst: string;
  pair: string;
  outsideTitle: string;
  outsideBody: string;
  copyLink: string;
  copied: string;

  connecting: string;
  digitsTitle: string;
  digitsBody: string;
  digitsSpoken: (digits: string) => string;
  waitingForMac: string;
  passkeyTitle: string;
  passkeyBody: string;
  makePasskey: string;
  passkeyClosed: string;
  finishing: string;
  failed: Record<
    | "bad_link"
    | "other_site"
    | "used"
    | "storage"
    | "no_passkeys"
    | "door"
    | "relay_off"
    | "unreachable"
    | "mac_away"
    | "ended"
    | "taken"
    | "full"
    | "passkey_failed",
    string
  >;
  failedTitle: string;
  startAgain: string;

  live: string;
  reaching: string;
  down: (why: string, away: "offline" | "paused" | "sleeping" | "off" | null) => string;
  greyed: (when: string) => string;
  /// A chat kept from before, shown at once while the Mac is asked for what it missed (item 278c).
  catchingUp: (when: string) => string;
  clearedTitle: string;
  clearedBody: string;
  forgottenTitle: string;
  forgottenBody: string;
  states: { working: string; needs_you: string; done: string };
  loadingChats: string;
  /// Under an open chat whose answer is slower than 3 seconds (docs/multi-machine.md, part 13).
  stillLoading: string;
  /// What stands in place of a chat's messages while nothing of it is held: never an empty chat.
  chatLoading: string;
  chatNotLoaded: string;
  /// The chat is gone at the Mac (`no_chat`): the person is back at the list, and is told so.
  chatGone: string;
  noChatsTitle: string;
  noChatsBody: string;
  updated: (when: string) => string;
  allChats: string;
  stepNow: (step: string) => string;
  you: string;
  reply: string;
  messagesTitle: string;
  linksNote: string;
  asksTitle: string;

  approvalNeeded: string;
  startPlan: string;
  inCwd: (cwd: string) => string;
  askedBy: (who: string) => string;
  allowOnce: string;
  allowing: string;
  no: string;
  sayingNo: string;
  confirm: string;
  answerLabel: string;
  otherLabel: string;
  sendAnswer: string;
  answerFirst: string;
  sending: string;
  skipHint: string;
  onlyOnMac: string;
  /// A command longer than a phone is sent: its start is shown, and only the Mac can allow it.
  tooLongHere: string;
  /// A command the Mac shows as it is because it may hold a key: it stays on the Mac, and only the Mac can allow it.
  keyedHere: string;
  /// A command that holds characters that do not show: each is a visible mark, as on the Mac's card.
  hiddenHere: string;
  answerWhenBack: string;
  /// An ask shown without its buttons until the Mac has answered for its chat on this link, since it may have been settled there.
  askWaiting: string;
  notes: Record<
    | "allowed"
    | "declined"
    | "answered"
    | "stopped"
    | "confirm"
    | "passkey_failed"
    | "changed"
    | "closed"
    | "gone"
    | "not_offered"
    | "needs_update"
    | "busy"
    | "late"
    | "not_taken"
    | "no_turn"
    | "passkey_refused"
    | "forgotten"
    | "level"
    | "no_answer"
    | "uncertain"
    | "in_use"
    | "already_open"
    | "one_preview"
    | "too_long"
    | "no_lane"
    | "path_refused"
    | "unread"
    | "no_editor"
    | "no_project"
    | "role"
    | "not_editable"
    | "too_large"
    | "unwritten"
    | "displaced_kept"
    | "bad_file",
    string
  >;
  /// The composer's + and its sheet on a coding chat whose Mac takes a text file (item 343b): the same words as the chat with
  /// Manut's, since it is the same sheet.
  attach: AttachWords;
  outcomes: { allowed: string; declined: string; expired: string; answered: string };
  stop: string;
  stopping: string;

  forget: string;
  forgetting: string;
  forgetTitle: string;
  forgetBody: string;
  forgetConfirm: string;
  keep: string;
  forgetFailed: string;

  /// "Tell me when my Mac needs me" (item 78d): the switch, what it does, and why it did not turn on.
  notifyTitle: string;
  notifyBody: string;
  notifyInstall: string;
  notifyNotes: Record<"denied" | "failed" | "refused" | "mac" | "later", string>;
  /// The notification itself, which the service worker shows on a push (src/app/swPush.ts holds the same words, since the
  /// worker is built on its own and cannot import this table; a test keeps the two the same).
  pushTitle: string;

  passkeyName: string;
  practice: string;
  practiceDigits: string;
  practiceTypeDigits: string;
};

/// The English table. The iPhone app changes the few lines that speak of a browser (apps/phone/src/strings.ts).
export const macEn: MacStrings = {
  plain: plainWords.en,
  preview: previewWords,
  sims: simWords,
  files: fileWords,
  editor: editorWords,
  terminalTitle: (machine) => `Terminal on ${machine}`,
  terminalHelp: (machine) => `What you type here runs on ${machine}, as if you sat at it. It closes after 15 minutes without typing, and when the connection drops.`,
  terminalOpen: "Open a terminal",
  terminalOpening: "Opening terminal",
  terminalClose: "Close terminal",
  terminalClosed: "Terminal closed. Open again with your passkey.",
  terminalFailed: "The terminal could not open. Try again.",
  terminalInputFailed: "Your typing could not be sent. Close the terminal and open it again.",
  terminalFolder: "Start in",
  terminalHome: "Home folder",
  terminalInput: "Type in terminal",
  management: machineManagementWords,
  title: "Your machines",
  pairMachine: "Pair a machine",
  machine: "Machine",
  machineList: "Paired machines",
  newThread: "New thread",
  project: "Project",
  agent: "Agent",
  chooseAgent: "Choose an agent",
  freest: "Freest",
  noMachine: "No machine can take this thread.",
  noMachineRole: (names) => `No machine can take this thread. Kept for other work: ${names}`,
  roleChanged: (name) => `${name} is now kept for other projects, so nothing was sent. Pick another machine.`,
  chipKept: (named) => `${named}, kept for this project`,
  roleOption: (name, role) => `${name} (${role})`,
  roleNamed: "Only when picked by name",
  roleProjects: (names) => `Kept for ${names}`,
  roleProjectsNone: "Kept for projects it does not list now",
  noRoom: "No room now. This thread will wait.",
  pickChanged: "The machine pick changed. Read the chip and press Start again.",
  start: "Start",
  startFailed: "The thread did not start. Read the result and try again.",
  threadTitle: "Thread title",
  firstMessage: "First message",
  model: "Model",
  effort: "Effort",
  machineDefault: "Machine default",
  messageLabel: "Message this coding chat",
  sendMessage: "Send message",
  pictureFailed: "This picture could not be read. Try again.",
  revoke: "Revoke a device",
  revokeDevice: "Device id (leave empty for this browser)",
  revokeBody: "This machine removes the device and closes its connections. Revoking another device needs its own passkey confirmation. Revoking this browser needs none.",
  revokeConfirm: "Revoke on this machine",
  actionDone: "Done on this machine.",
  actionUnknown: "The machine did not confirm the result. Check its chats before trying again.",
  chooseProject: "Choose a project",
  revokeEverywhere: "Revoke this browser everywhere",
  revokeEverywhereBody: "Remove this browser from every connected machine? A machine that is offline still lists it until you revoke it there.",
  revokeEverywhereConfirm: "Revoke everywhere",
  revokeEverywhereAsked: (asked, missed) =>
    `Asked ${asked === 1 ? "1 machine" : `${asked} machines`} to remove this browser.${missed > 0 ? ` ${missed === 1 ? "1 machine was" : `${missed} machines were`} not connected and still ${missed === 1 ? "lists" : "list"} it.` : ""}`,
  online: "Online",
  rowConnecting: "Connecting",
  chooseMachine: "Choose a machine to see its chats.",
  chipAgent: "Choose an agent to see which machine takes this thread.",
  notSeen: "Not seen in this tab yet",
  loadFailed: "The paired machines could not be read. Try opening this tab again.",
  machineNumber: (n) => `Machine ${n}`,
  freestNamed: (name) => `Freest: ${name}`,
  projectOn: (project, machine) => `${project} (on ${machine})`,
  lastSeen: (when) => `Last seen ${when}`,
  machineLoad: (working, waiting, asks) => `${working} working, ${waiting} waiting, ${asks} need you`,
  showPicture: (name) => `Show picture: ${name}`,
  checking: "Checking whether your Mac can be reached",
  unavailableTitle: "Reaching your Mac isn't available yet",
  unavailableBody: "Manut AI hasn't switched on the way a phone reaches a Mac. Sharing and access in your Mac's Settings says when it is.",

  scanTitle: "Scan the code on your Mac",
  scanBody: "On your Mac, open Settings, then Sharing and access, and press Pair a phone.",
  scan: "Scan",
  scanning: "Point the camera at the code on your Mac.",
  cancelScan: "Cancel",
  noScanner: "This browser can't read a code with the camera. Press Copy link on your Mac and paste it below.",
  cameraRefused: "The camera isn't available, so nothing was scanned. Paste the link instead.",
  scanNotCode: "That code isn't from Manut AI. Scan the code under Pair a phone on your Mac.",
  pasteLabel: "or paste the link",
  pasteHelp: "The link your Mac copies when you press Copy link. It works once.",
  pasteFirst: "Paste the link from your Mac first.",
  pair: "Pair",
  outsideTitle: "Pair from the app on your Home Screen",
  outsideBody:
    "This link opened in the browser, which keeps nothing for the app on your Home Screen, so nothing was paired. Copy the link, open Manut AI from your Home Screen, go to Your machines and paste it there.",
  copyLink: "Copy link",
  copied: "Copied. Paste it in the app.",

  connecting: "Reaching your Mac",
  digitsTitle: "Type these on your Mac",
  digitsBody: "Your Mac asks for the four digits this phone shows. They work once.",
  digitsSpoken: (digits) => `The four digits are ${digits.split("").join(" ")}`,
  waitingForMac: "Waiting for your Mac",
  passkeyTitle: "Your Mac took the code",
  passkeyBody: "Make a passkey to finish. Your phone asks for Face ID or its passcode, and every Allow from this phone asks again.",
  makePasskey: "Make a passkey",
  passkeyClosed: "The passkey wasn't made. Press Make a passkey again while your Mac waits.",
  finishing: "Finishing",
  failed: {
    bad_link: "That isn't a pairing code from Manut AI. Copy the link on your Mac again.",
    other_site: "That code is for another Manut AI address. Pair from the Manut AI your Mac uses.",
    used: "This phone already used that code. On your Mac, press Pair a phone again for a new one.",
    storage: "This phone could not keep the pairing. If your Mac lists this phone, unpair it there, then start again.",
    no_passkeys: "This browser can't make a passkey, so it can't answer for your Mac. Use Safari on an iPhone, or Chrome on Android.",
    door: "That code has run out or was used. On your Mac, press Pair a phone again for a new one.",
    relay_off: "Reaching your Mac isn't available yet.",
    unreachable: "Manut AI could not be reached. Check your connection, then start again on your Mac.",
    mac_away: "Your Mac isn't connected. Open Manut AI on your Mac, then start again there.",
    ended: "Your Mac ended this pairing. If the digits were typed wrong or too late, press Pair a phone on your Mac and start again.",
    taken: "That passkey already belongs to another phone your Mac knows. Start again on your Mac.",
    full: "Your Mac already has the most phones it pairs. Unpair one on your Mac, then start again.",
    passkey_failed: "This phone could not make the passkey. Start again on your Mac.",
  },
  failedTitle: "This phone isn't paired",
  startAgain: "Start again",

  live: "Connected to your Mac",
  reaching: "Reaching your Mac",
  down: (why, away) =>
    why === "offline"
      ? "You're offline."
      : why === "mac_away"
        ? away === "sleeping"
          ? "Your Mac is asleep."
          : away === "paused" || away === "off"
            ? "Your Mac has reaching it from a phone switched off."
            : "Your Mac isn't connected."
        : why === "relay_off"
          ? "Reaching your Mac isn't available right now."
          : why === "replaced"
            ? "Another copy of this phone connected to your Mac."
            : "Your Mac isn't answering.",
  greyed: (when) => `What you see was current at ${when}. Nothing can be answered until your Mac is back, and this clears 15 minutes after that time.`,
  catchingUp: (when) => `As of ${when}. Bringing it up to date.`,
  clearedTitle: "Waiting for your Mac",
  clearedBody: "Your Mac hasn't answered for 15 minutes, so this phone cleared what it showed. It shows again when your Mac is back.",
  forgottenTitle: "Your Mac doesn't know this phone",
  forgottenBody: "It was unpaired on the Mac. Forget this Mac here, then pair again from your Mac if you want to.",
  states: { working: "Working", needs_you: "Needs you", done: "Done" },
  loadingChats: "Loading your Mac's chats",
  stillLoading: "Still loading",
  chatLoading: "Loading",
  chatNotLoaded: "Not loaded. Your Mac is not connected.",
  chatGone: "That chat is no longer on your Mac.",
  noChatsTitle: "No chats yet",
  noChatsBody: "Chats you start on your Mac show here.",
  updated: (when) => `Updated ${when}`,
  allChats: "All chats",
  stepNow: (step) => `Now: ${step}`,
  you: "You",
  reply: "Reply",
  messagesTitle: "Messages",
  linksNote: "Links in replies don't open from here. Open them on your Mac.",
  asksTitle: "Asks",

  approvalNeeded: "Approval needed",
  startPlan: "Start working on this plan?",
  inCwd: (cwd) => `in ${cwd}`,
  askedBy: (who) => `Asked by ${who}`,
  allowOnce: "Approve",
  allowing: "Approving",
  no: "Not now",
  sayingNo: "Saying no",
  confirm: "Confirm",
  answerLabel: "Your answer",
  otherLabel: "Or type your own",
  sendAnswer: "Send answer",
  answerFirst: "Choose or type an answer first.",
  sending: "Sending",
  skipHint: "Leave one empty to skip it.",
  onlyOnMac: "Answer this one on your Mac.",
  tooLongHere: "This command is too long to show here in full, so only your Mac can allow it.",
  keyedHere: "This command may hold a key, so it stays on your Mac, and only your Mac can allow it.",
  hiddenHere: "This command holds hidden characters. Each is shown here as a mark like ⟨U+202E⟩.",
  answerWhenBack: "It can be answered once your Mac is back.",
  askWaiting: "Waiting for your Mac",
  notes: {
    allowed: "Allowed once.",
    declined: "You said no.",
    answered: "Answer sent.",
    stopped: "Stopped.",
    confirm: "This needs Face ID or your passcode. Press Confirm to try again.",
    passkey_failed: "This phone could not use its passkey. Answer it on your Mac instead.",
    changed: "It changed since you saw it. Read it again before you answer.",
    closed: "This was already answered.",
    gone: "This is no longer on your Mac.",
    not_offered: "That answer is only on your Mac.",
    needs_update: "This needs a newer Manut AI on the Mac. Answer it on your Mac.",
    busy: "Your Mac has too many answers waiting. Try again in a moment.",
    late: "That took too long. Try again.",
    not_taken: "Your Mac could not do it. Look on your Mac.",
    uncertain: "It may have typed part of that. Look at the picture before sending it again.",
    in_use: "Another phone has control of that, or your Mac is busy with it. Try again in a moment.",
    already_open: "Your Mac already has that screen open for this phone. Close it first. If you cannot see it here, try again in a few seconds.",
    one_preview: "Your Mac can show only one preview at a time, and one is open now. Try again once it is closed.",
    too_long: "That has too many %s to type in one go. Send it in parts.",
    no_turn: "Nothing is running in this chat now.",
    passkey_refused: "Your Mac did not accept this phone's passkey. Answer it on your Mac instead.",
    forgotten: "Your Mac doesn't know this phone any more.",
    level: "Your Mac doesn't let this phone do that. Answer it on your Mac, or change what this phone can do in Settings, Sharing and access on your Mac.",
    no_answer: "Your Mac did not answer, so nothing was done. Try again once it is back.",
    no_lane: "That lane is no longer on your Mac.",
    path_refused: "Your Mac doesn't show that file from here. List the files again and try once more.",
    unread: "Your Mac could not read that. Try again.",
    no_editor: "Your Mac does not have that editor now.",
    no_project: "That project is not on your Mac's list now.",
    role: "That machine is kept for other projects now. Pick another machine and press Start again.",
    not_editable: "Your Mac does not save that file from here: it shows it masked, cut short or as not text. Nothing was written.",
    too_large: "That text is over the 256 KiB a save carries. Nothing was written.",
    unwritten: "Your Mac could not write the file. Nothing was written.",
    displaced_kept: "Your Mac may have written your draft, and a newer version of the file was kept beside it in a .manut-edit file. Look at the file before you save again.",
    bad_file: "Your Mac would not take that file. Attach a text file of up to 20,000 characters.",
  },
  attach: attachEn,
  outcomes: { allowed: "Allowed", declined: "Declined", expired: "Nobody answered in time", answered: "Answered" },
  stop: "Stop",
  stopping: "Stopping",

  forget: "Forget this machine",
  forgetting: "Forgetting",
  forgetTitle: "Forget this machine?",
  forgetBody:
    "This browser deletes its key for this machine and stops showing its chats. If connected, it also asks the machine to revoke this browser. If offline, unpair it on the machine too. The passkey stays in this phone's passwords until you delete it there.",
  forgetConfirm: "Forget",
  keep: "Keep it",
  forgetFailed: "This phone could not delete its key. Try again.",

  notifyTitle: "Tell me when a machine needs me",
  notifyBody:
    "When something waits for you and this phone isn't connected, it shows “Your Mac needs you” and nothing more. To send it, the relay keeps this phone's push address.",
  notifyInstall: "To be told when your Mac needs you, open Manut AI from your Home Screen.",
  notifyNotes: {
    denied: "Notifications are off for Manut AI on this phone. Turn them on in the phone's Settings, then try again.",
    failed: "This phone could not turn on notifications. Try again.",
    refused: "This browser's notifications can't come from your Mac. Use Safari on an iPhone, or Chrome on Android.",
    mac: "Your Mac can't send notifications yet. Update Manut AI on your Mac, then try again.",
    later: "Your Mac hears this the next time this phone connects.",
  },
  pushTitle: "Your Mac needs you",

  passkeyName: "Your Mac",
  practice: "There is no Mac in practice: paste any text to pair with a pretend one, which is forgotten when the page reloads.",
  practiceDigits: "There is no Mac in practice to type these into.",
  practiceTypeDigits: "Type them for me",
};

export const attachTh: AttachWords = {
  attach: "แนบไฟล์ข้อความ",
  title: "แนบไฟล์ข้อความ",
  chooseFile: "เลือกไฟล์ข้อความ",
  pasteLabel: "หรือวางข้อความที่นี่",
  nameLabel: "ชื่อไฟล์ (ไม่บังคับ)",
  addPasted: "แนบข้อความ",
  cancel: "ยกเลิก",
  textOnly: "รองรับเฉพาะไฟล์ข้อความตอนนี้ ยังส่งรูปภาพและ PDF ไม่ได้",
  remove: (name) => `เอา ${name} ออก`,
  chars: (count) => `${count.toLocaleString()} ตัวอักษร`,
  why: {
    binary: "ส่งได้เฉพาะไฟล์ข้อความ ยังส่งรูปภาพและ PDF ไม่ได้",
    too_long: "ไฟล์นี้ยาวเกิน 20,000 ตัวอักษร ส่งแยกเป็นส่วนๆ แทนนะ",
    empty: "ไฟล์นี้ว่างเปล่า",
    bad_name: "ชื่อไฟล์ต้องเป็นบรรทัดเดียว ไม่เกิน 120 ตัวอักษร และไม่มีเครื่องหมายคำพูดคู่",
  },
};
