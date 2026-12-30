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

export type MoveLang = "en" | "th" | "ja" | "ko" | "zh";

export type MoveWhyKey =
  | "level"
  | "notOffered"
  | "noProject"
  | "sameMachine"
  | "changed"
  | "tooLarge"
  | "exists"
  | "outsideHome"
  | "badPath"
  | "noParent"
  | "inRepository"
  | "busy"
  | "diskCritical"
  | "configRisk"
  | "lane"
  | "detached"
  | "noCommits"
  | "notGit"
  | "tooMany"
  | "oddName"
  | "hash"
  | "passkey"
  | "noAnswer"
  | "cancelled"
  | "other";

export type MoveWords = {
  title: string;
  open: string;
  close: string;
  intro: (source: string) => string;
  project: string;
  projectChoose: string;
  reading: string;
  branches: string;
  branchCurrent: (name: string) => string;
  branchBase: (name: string) => string;
  patch: (n: number, size: string) => string;
  files: (n: number, size: string) => string;
  remote: (address: string) => string;
  noRemote: string;
  size: (size: string) => string;
  relayLimit: (limit: string) => string;
  overLimit: (size: string, limit: string) => string;
  held: string;
  heldRow: (path: string, where: string, why: string) => string;
  heldKey: string;
  heldUnread: string;
  heldPatch: string;
  heldFile: string;
  left: string;
  leftRow: (path: string, why: string) => string;
  leftWhy: Record<"repository" | "lane" | "link" | "special" | "name", string>;
  never: string;
  submodules: string;
  target: string;
  targetChoose: string;
  targetNone: string;
  folder: string;
  folderHelp: (name: string) => string;
  folderInvalid: string;
  touch: string;
  review: string;
  confirmTitle: string;
  confirmBody: (project: string, source: string, target: string, folder: string, branches: number, size: string) => string;
  confirmDigest: (fingerprint: string) => string;
  confirmMove: string;
  confirmBack: string;
  confirmPasskey: (machine: string) => string;
  passkeyWaiting: (machine: string) => string;
  cancel: string;
  again: string;
  moving: (done: string, total: string) => string;
  stageOpeningTarget: (target: string) => string;
  stageOpeningSource: (source: string) => string;
  stageStreaming: (percent: number) => string;
  done: (name: string, target: string, source: string) => string;
  stopped: (target: string) => string;
  stoppedUncertain: (target: string) => string;
  why: (reason: string) => string;
  whyMap: Record<MoveWhyKey, string>;
};

/// Move a project between two paired machines from the web or phone tab (item 108i, docs/multi-machine.md, part 10):
/// written in all five languages supported by the app so every prompt, held-key warning, confirmation summary and
/// refusal code stays clear and free of raw paths or secrets.
export const moveWords: Record<MoveLang, MoveWords> = {
  en: {
    title: "Move a project to another machine",
    open: "Move a project",
    close: "Close",
    intro: (source) => `Copies a project from ${source} to another machine. Nothing is deleted on either machine: the copy on ${source} stays until you remove it there.`,
    project: "Project",
    projectChoose: "Choose a project",
    reading: "Reading what would go...",
    branches: "Branches",
    branchCurrent: (name) => `${name}: checked out there, it always goes`,
    branchBase: (name) => `${name}: its base`,
    patch: (n, size) => `Changes not committed yet, in files git tracks: ${n} ${n === 1 ? "file" : "files"}, ${size}`,
    files: (n, size) => `New files git does not ignore: ${n} ${n === 1 ? "file" : "files"}, ${size}`,
    remote: (address) => `Remote address, without any user or password: ${address}`,
    noRemote: "No remote address goes: the project has none, or none that can be carried safely.",
    size: (size) => `About ${size} in all`,
    relayLimit: (limit) => `Current road limit: ${limit} at most.`,
    overLimit: (size, limit) => `This project is about ${size}, which is over the ${limit} limit on the current road. Pick fewer branches, or use a direct connection if you are on the relay.`,
    held: "Held back because they look like they hold a key. They stay on the source machine. Take the key out, or leave the file out, and look again to move it:",
    heldRow: (path, where, why) => `${path} (${where}): ${why}`,
    heldKey: "looks like it holds a key",
    heldUnread: "too large to check for a key",
    heldPatch: "its changes",
    heldFile: "new file",
    left: "Left out, and named here so nothing is dropped silently:",
    leftRow: (path, why) => `${path}: ${why}`,
    leftWhy: {
      repository: "a project of its own",
      lane: "a lane's folder",
      link: "a link",
      special: "not a plain file",
      name: "a name this move cannot carry",
    },
    never: "Never moved: files git ignores (such as .env), git's own settings and hooks, lane folders, and the app's own records.",
    submodules: "Submodules are not carried. Run git submodule update on the other machine.",
    target: "Move to",
    targetChoose: "Choose a machine",
    targetNone: "No other machine can take a move right now. Another paired machine must be online with Work permission.",
    folder: "New folder on that machine",
    folderHelp: (name) => `A folder that does not exist yet, one level below a folder in that machine's home, written from ~/ (for example ~/Developer/${name}).`,
    folderInvalid: "Enter a folder name under 1024 bytes with no control characters.",
    touch: "Both machines ask for your passkey for the exact list above: the target machine first, then the source machine.",
    review: "Review move",
    confirmTitle: "Confirm this project copy",
    confirmBody: (project, source, target, folder, branches, size) => `Copy ${project} (${branches} ${branches === 1 ? "branch" : "branches"}, about ${size}) from ${source} to ${target} at ${folder}. Nothing is deleted on either machine.`,
    confirmDigest: (fingerprint) => `Plan check: ${fingerprint}`,
    confirmMove: "Confirm and move",
    confirmBack: "Back",
    confirmPasskey: (machine) => `Confirm passkey for ${machine}`,
    passkeyWaiting: (machine) => `Passkey confirmation needed for ${machine}. Press the confirm button to continue.`,
    cancel: "Cancel",
    again: "Look again",
    moving: (done, total) => `Moving: ${done} of ${total}`,
    stageOpeningTarget: (target) => `Waiting for passkey confirmation on ${target}.`,
    stageOpeningSource: (source) => `Waiting for passkey confirmation on ${source}.`,
    stageStreaming: (percent) => `Copying project files: ${percent}% complete.`,
    done: (name, target, source) => `Moved. ${name} is on ${target}. The copy on ${source} is untouched.`,
    stopped: (target) => `Stopped. Nothing was built on ${target}.`,
    stoppedUncertain: (target) => `Stopped before ${target} confirmed the result. Check ${target} before trying again.`,
    why: (reason) => `Not moved: ${reason}`,
    whyMap: {
      level: "this device does not have Work permission on both machines",
      notOffered: "that machine is not set up to take a move",
      noProject: "Manut AI does not list that project on the source machine",
      sameMachine: "source and target cannot be the same machine",
      changed: "the project or plan changed after you read the list; look again",
      tooLarge: "it is too large for the current connection limit (256 MB over the relay, 4 GB direct)",
      exists: "that folder already exists there; pick one that does not",
      outsideHome: "that folder is not under the home folder of that machine's user",
      badPath: "that is not a folder name the machine can use",
      noParent: "the folder above it does not exist there",
      inRepository: "that folder is inside another project",
      busy: "a move or another passkey action is already in progress; try again in a moment",
      diskCritical: "that disk is nearly full",
      configRisk: "the project's git settings name a program git would run, so it is not read",
      lane: "this is a lane's folder, which is never moved",
      detached: "no branch is checked out there; check one out first",
      noCommits: "the project has no commit yet",
      notGit: "this folder is not the root of a git project",
      tooMany: "too many changed or new files; commit or ignore some first",
      oddName: "a changed file has a name or a kind this move cannot carry; commit it first",
      hash: "a part arrived changed or out of order, so nothing was built",
      passkey: "the passkey was not accepted in time",
      noAnswer: "a machine went offline or did not answer",
      cancelled: "you stopped it",
      other: "something went wrong, and nothing was built",
    },
  },
  th: {
    title: "ย้ายโปรเจกต์ไปเครื่องอื่น",
    open: "ย้ายโปรเจกต์",
    close: "ปิด",
    intro: (source) => `คัดลอกโปรเจกต์จาก ${source} ไปยังอีกเครื่องหนึ่ง ไม่มีการลบอะไรทั้งสองฝั่ง สำเนาบน ${source} จะยังอยู่จนกว่าคุณจะลบเอง`,
    project: "โปรเจกต์",
    projectChoose: "เลือกโปรเจกต์",
    reading: "กำลังตรวจดูรายการที่จะย้าย...",
    branches: "Branch",
    branchCurrent: (name) => `${name}: กำลัง checkout อยู่ที่นั่น จะถูกย้ายไปด้วยเสมอ`,
    branchBase: (name) => `${name}: branch ฐาน`,
    patch: (n, size) => `การเปลี่ยนแปลงที่ยังไม่ commit ในไฟล์ที่ git ติดตาม: ${n} ไฟล์, ${size}`,
    files: (n, size) => `ไฟล์ใหม่ที่ git ไม่ได้ละเว้น: ${n} ไฟล์, ${size}`,
    remote: (address) => `ที่อยู่ remote โดยไม่มีชื่อผู้ใช้หรือรหัสผ่าน: ${address}`,
    noRemote: "ไม่ย้ายที่อยู่ remote: โปรเจกต์ไม่มี remote หรือไม่มีที่อยู่ที่ย้ายได้อย่างปลอดภัย",
    size: (size) => `รวมทั้งหมดประมาณ ${size}`,
    relayLimit: (limit) => `ขีดจำกัดของเส้นทางตอนนี้: สูงสุด ${limit}`,
    overLimit: (size, limit) => `โปรเจกต์นี้มีขนาดประมาณ ${size} ซึ่งเกินขีดจำกัด ${limit} ของเส้นทางนี้ เลือก branch ให้น้อยลง หรือใช้การเชื่อมต่อโดยตรงหากกำลังใช้รีเลย์`,
    held: "กันไว้เพราะดูเหมือนมีคีย์ลับอยู่ ไฟล์เหล่านี้จะยังอยู่ที่เครื่องต้นทาง เอาคีย์ออกหรือเว้นไฟล์นี้ออกแล้วตรวจดูอีกครั้งเพื่อย้าย:",
    heldRow: (path, where, why) => `${path} (${where}): ${why}`,
    heldKey: "ดูเหมือนมีคีย์ลับอยู่",
    heldUnread: "ใหญ่เกินกว่าจะตรวจหาคีย์ลับ",
    heldPatch: "การเปลี่ยนแปลงของไฟล์",
    heldFile: "ไฟล์ใหม่",
    left: "เว้นออกและระบุไว้ตรงนี้เพื่อไม่ให้มีอะไรหายไปเงียบๆ:",
    leftRow: (path, why) => `${path}: ${why}`,
    leftWhy: {
      repository: "เป็นโปรเจกต์แยกต่างหาก",
      lane: "โฟลเดอร์ของเลน",
      link: "ลิงก์",
      special: "ไม่ใช่ไฟล์ปกติ",
      name: "ชื่อที่การย้ายนี้รองรับไม่ได้",
    },
    never: "จะไม่ย้ายเด็ดขาด: ไฟล์ที่ git ละเว้น (เช่น .env), การตั้งค่าและ hook ของ git เอง, โฟลเดอร์เลน และบันทึกภายในของแอป",
    submodules: "ไม่ย้าย submodule ไปด้วย ให้รัน git submodule update บนเครื่องปลายทาง",
    target: "ย้ายไปที่",
    targetChoose: "เลือกเครื่อง",
    targetNone: "ตอนนี้ยังไม่มีเครื่องอื่นที่รับการย้ายได้ ต้องมีเครื่องที่จับคู่อีกเครื่องออนไลน์และให้สิทธิ์ทำงาน",
    folder: "โฟลเดอร์ใหม่บนเครื่องนั้น",
    folderHelp: (name) => `โฟลเดอร์ที่ยังไม่มีอยู่ ใต้โฟลเดอร์ใน home ของเครื่องนั้นหนึ่งชั้น เขียนจาก ~/ (เช่น ~/Developer/${name})`,
    folderInvalid: "ระบุชื่อโฟลเดอร์ไม่เกิน 1024 ไบต์และไม่มีอักขระควบคุม",
    touch: "ทั้งสองเครื่องจะขอให้คุณยืนยันด้วย passkey สำหรับรายการด้านบนทั้งหมด โดยเริ่มจากเครื่องปลายทางแล้วตามด้วยเครื่องต้นทาง",
    review: "ตรวจสอบก่อนย้าย",
    confirmTitle: "ยืนยันการคัดลอกโปรเจกต์",
    confirmBody: (project, source, target, folder, branches, size) => `คัดลอก ${project} (${branches} branch, ประมาณ ${size}) จาก ${source} ไปที่ ${target} ในโฟลเดอร์ ${folder} ไม่มีการลบอะไรทั้งสองฝั่ง`,
    confirmDigest: (fingerprint) => `รหัสตรวจรายการ: ${fingerprint}`,
    confirmMove: "ยืนยันและย้ายเลย",
    confirmBack: "ย้อนกลับ",
    confirmPasskey: (machine) => `ยืนยัน passkey สำหรับ ${machine}`,
    passkeyWaiting: (machine) => `ต้องยืนยัน passkey สำหรับ ${machine} กดปุ่มยืนยันเพื่อทำต่อ`,
    cancel: "ยกเลิก",
    again: "ตรวจดูอีกครั้ง",
    moving: (done, total) => `กำลังย้าย: ${done} จาก ${total}`,
    stageOpeningTarget: (target) => `กำลังรอยืนยัน passkey บน ${target}`,
    stageOpeningSource: (source) => `กำลังรอยืนยัน passkey บน ${source}`,
    stageStreaming: (percent) => `กำลังคัดลอกไฟล์โปรเจกต์: เสร็จแล้ว ${percent}%`,
    done: (name, target, source) => `ย้ายแล้ว ${name} อยู่บน ${target} แล้ว สำเนาบน ${source} ยังอยู่เหมือนเดิม`,
    stopped: (target) => `หยุดแล้ว ยังไม่มีการสร้างอะไรบน ${target}`,
    stoppedUncertain: (target) => `หยุดก่อนที่ ${target} จะยืนยันผล ตรวจดูบน ${target} ก่อนลองอีกครั้ง`,
    why: (reason) => `ไม่ได้ย้าย: ${reason}`,
    whyMap: {
      level: "อุปกรณ์นี้ยังไม่มีสิทธิ์ทำงานบนทั้งสองเครื่อง",
      notOffered: "เครื่องนั้นไม่ได้ตั้งค่าให้รับการย้าย",
      noProject: "Manut AI ไม่มีรายการโปรเจกต์นั้นบนเครื่องต้นทาง",
      sameMachine: "เครื่องต้นทางและเครื่องปลายทางต้องไม่ใช่เครื่องเดียวกัน",
      changed: "โปรเจกต์หรือรายการมีการเปลี่ยนแปลงหลังจากตรวจดู ให้ตรวจดูอีกครั้ง",
      tooLarge: "ขนาดใหญ่เกินขีดจำกัดของเส้นทางที่ส่ง (จำกัด 256 MB ผ่านรีเลย์ หรือ 4 GB เมื่อเชื่อมต่อโดยตรง)",
      exists: "มีโฟลเดอร์นั้นอยู่แล้วบนเครื่องปลายทาง เลือกชื่อที่ยังไม่มี",
      outsideHome: "โฟลเดอร์นั้นไม่ได้อยู่ใต้โฟลเดอร์ home ของผู้ใช้บนเครื่องนั้น",
      badPath: "ชื่อโฟลเดอร์นั้นใช้งานบนเครื่องปลายทางไม่ได้",
      noParent: "โฟลเดอร์ชั้นบนของเส้นทางนั้นยังไม่มีอยู่บนเครื่องปลายทาง",
      inRepository: "โฟลเดอร์นั้นอยู่ภายในโปรเจกต์อื่น",
      busy: "กำลังมีการย้ายหรือการยืนยันอื่นอยู่ ลองอีกครั้งในอีกสักครู่",
      diskCritical: "พื้นที่ดิสก์บนเครื่องนั้นใกล้เต็มแล้ว",
      configRisk: "การตั้งค่า git ของโปรเจกต์ระบุโปรแกรมที่ git จะรัน จึงไม่อ่านไฟล์นี้",
      lane: "นี่คือโฟลเดอร์ของเลน ซึ่งจะไม่ถูกย้าย",
      detached: "ไม่ได้ checkout branch ใดไว้ที่นั่น ให้ checkout branch ก่อน",
      noCommits: "โปรเจกต์ยังไม่มี commit เลย",
      notGit: "โฟลเดอร์นี้ไม่ใช่รากของโปรเจกต์ git",
      tooMany: "มีไฟล์ที่เปลี่ยนหรือไฟล์ใหม่มากเกินไป commit หรือละเว้นบางไฟล์ก่อน",
      oddName: "มีไฟล์ที่เปลี่ยนซึ่งชื่อหรือชนิดไม่รองรับในการย้ายนี้ commit ก่อน",
      hash: "ข้อมูลบางส่วนมาถึงผิดเพี้ยนหรือสลับลำดับ จึงไม่ได้สร้างอะไร",
      passkey: "ไม่ได้ยืนยัน passkey ภายในเวลาที่กำหนด",
      noAnswer: "เครื่องออฟไลน์หรือไม่ตอบสนอง",
      cancelled: "คุณกดหยุดไว้",
      other: "เกิดข้อผิดพลาดขึ้น และยังไม่มีการสร้างอะไร",
    },
  },
  ja: {
    title: "プロジェクトを別のマシンへ移動",
    open: "プロジェクトを移動",
    close: "閉じる",
    intro: (source) => `${source} から別のマシンへプロジェクトをコピーします。どちらのマシンでも何も削除されません。${source} のコピーはご自身で削除するまで残ります。`,
    project: "プロジェクト",
    projectChoose: "プロジェクトを選択",
    reading: "移動される内容を読み込み中...",
    branches: "ブランチ",
    branchCurrent: (name) => `${name}: チェックアウト中のため必ず移動します`,
    branchBase: (name) => `${name}: ベースブランチ`,
    patch: (n, size) => `コミットされていない変更（git が追跡するファイル）: ${n} ファイル、${size}`,
    files: (n, size) => `git が無視しない新しいファイル: ${n} ファイル、${size}`,
    remote: (address) => `リモートのアドレス（ユーザー名とパスワードは含みません）: ${address}`,
    noRemote: "リモートのアドレスは移動しません。プロジェクトに無いか、安全に運べないためです。",
    size: (size) => `合計およそ ${size}`,
    relayLimit: (limit) => `現在の経路の上限: 最大 ${limit}`,
    overLimit: (size, limit) => `このプロジェクトはおよそ ${size} で、現在の経路の上限（${limit}）を超えています。ブランチを減らすか、リレー経由の場合は直接接続を使ってください。`,
    held: "キーが入っていそうなため保留しました。移動元マシンに残ります。キーを取り除くかファイルを外してから、もう一度確認すると移動できます:",
    heldRow: (path, where, why) => `${path}（${where}）: ${why}`,
    heldKey: "キーが入っていそうです",
    heldUnread: "キーの有無を調べるには大きすぎます",
    heldPatch: "変更内容",
    heldFile: "新しいファイル",
    left: "移動しないもの（黙って落とさないよう、ここに示します）:",
    leftRow: (path, why) => `${path}: ${why}`,
    leftWhy: {
      repository: "それ自体が独立したプロジェクト",
      lane: "レーンのフォルダー",
      link: "リンク",
      special: "通常のファイルではない",
      name: "この移動では運べない名前",
    },
    never: "移動しないもの: git が無視するファイル（.env など）、git 自身の設定とフック、レーンのフォルダー、アプリ自身の記録。",
    submodules: "サブモジュールは移動しません。移動先のマシンで git submodule update を実行してください。",
    target: "移動先",
    targetChoose: "マシンを選択",
    targetNone: "今すぐ移動できる別のマシンがありません。Work 権限を持つ別のペアリング済みマシンがオンラインである必要があります。",
    folder: "そのマシンの新しいフォルダー",
    folderHelp: (name) => `まだ存在しないフォルダーで、そのマシンのホーム内にあるフォルダーの一つ下です。~/ から書いてください（例: ~/Developer/${name}）。`,
    folderInvalid: "制御文字を含まない 1024 バイト以内のフォルダー名を入力してください。",
    touch: "上のリストそのものについて、移動先マシンと移動元マシンの両方がパスキーの確認を求めます（移動先が先です）。",
    review: "移動内容を確認",
    confirmTitle: "プロジェクトのコピーを確認",
    confirmBody: (project, source, target, folder, branches, size) => `${project}（${branches} ブランチ、およそ ${size}）を ${source} から ${target} の ${folder} へコピーします。どちらのマシンでも何も削除されません。`,
    confirmDigest: (fingerprint) => `計画の確認コード: ${fingerprint}`,
    confirmMove: "確認して移動する",
    confirmBack: "戻る",
    confirmPasskey: (machine) => `${machine} のパスキーを確認`,
    passkeyWaiting: (machine) => `${machine} のパスキー確認が必要です。続けるには確認ボタンを押してください。`,
    cancel: "キャンセル",
    again: "もう一度確認",
    moving: (done, total) => `移動中: ${done} / ${total}`,
    stageOpeningTarget: (target) => `${target} でパスキーの確認を待っています。`,
    stageOpeningSource: (source) => `${source} でパスキーの確認を待っています。`,
    stageStreaming: (percent) => `プロジェクトファイルをコピー中: ${percent}% 完了。`,
    done: (name, target, source) => `移動しました。${name} は ${target} にあります。${source} のコピーはそのままです。`,
    stopped: (target) => `中止しました。${target} には何も作られていません。`,
    stoppedUncertain: (target) => `${target} の結果を確認する前に中断しました。もう一度試す前に ${target} を確認してください。`,
    why: (reason) => `移動できませんでした: ${reason}`,
    whyMap: {
      level: "このデバイスには両方のマシンでの Work 権限がありません",
      notOffered: "そのマシンは移動を受け付ける設定になっていません",
      noProject: "Manut AI は移動元マシンでそのプロジェクトを一覧にしていません",
      sameMachine: "移動元と移動先に同じマシンは選べません",
      changed: "リストを読んだ後にプロジェクトまたは計画が変わりました。もう一度確認してください",
      tooLarge: "現在の接続の上限に対して大きすぎます（リレー経由は 256 MB、直接接続は 4 GB まで）",
      exists: "そのフォルダーは既にあります。まだ無いフォルダーを指定してください",
      outsideHome: "そのフォルダーはそのマシンのユーザーのホームフォルダーの中にありません",
      badPath: "そのマシンで使えるフォルダー名ではありません",
      noParent: "その上のフォルダーが存在しません",
      inRepository: "そのフォルダーは別のプロジェクトの中にあります",
      busy: "別の移動またはパスキー操作が進行中です。少ししてからもう一度お試しください",
      diskCritical: "そのディスクはほぼ満杯です",
      configRisk: "プロジェクトの git 設定に git が実行するプログラムの指定があるため、読み取りません",
      lane: "これはレーンのフォルダーで、移動されることはありません",
      detached: "ブランチがチェックアウトされていません。先にチェックアウトしてください",
      noCommits: "プロジェクトにはまだコミットがありません",
      notGit: "このフォルダーは git プロジェクトのルートではありません",
      tooMany: "変更または新規のファイルが多すぎます。先にいくつかコミットするか無視してください",
      oddName: "変更されたファイルの名前または種類が移動できないものです。先にコミットしてください",
      hash: "一部が変わった状態または順序違いで届いたため、何も作られませんでした",
      passkey: "パスキーが時間内に受け付けられませんでした",
      noAnswer: "マシンがオフラインか応答しませんでした",
      cancelled: "中止しました",
      other: "問題が発生し、何も作られませんでした",
    },
  },
  ko: {
    title: "프로젝트를 다른 머신으로 이동",
    open: "프로젝트 이동",
    close: "닫기",
    intro: (source) => `${source}의 프로젝트를 다른 머신으로 복사합니다. 어느 쪽에서도 아무것도 삭제되지 않으며, ${source}의 사본은 직접 지우기 전까지 남습니다.`,
    project: "프로젝트",
    projectChoose: "프로젝트 선택",
    reading: "이동할 내용을 읽는 중...",
    branches: "브랜치",
    branchCurrent: (name) => `${name}: 체크아웃된 브랜치라서 항상 이동합니다`,
    branchBase: (name) => `${name}: 기준 브랜치`,
    patch: (n, size) => `아직 커밋하지 않은 변경(git이 추적하는 파일): 파일 ${n}개, ${size}`,
    files: (n, size) => `git이 무시하지 않는 새 파일: 파일 ${n}개, ${size}`,
    remote: (address) => `원격 주소(사용자 이름과 비밀번호 없음): ${address}`,
    noRemote: "원격 주소는 이동하지 않습니다. 프로젝트에 없거나 안전하게 옮길 수 없습니다.",
    size: (size) => `모두 약 ${size}`,
    relayLimit: (limit) => `현재 경로 한도: 최대 ${limit}`,
    overLimit: (size, limit) => `이 프로젝트는 약 ${size}이며 현재 경로 한도(${limit})를 넘습니다. 브랜치를 줄이거나 릴레이를 사용 중이라면 직접 연결을 사용해 주세요.`,
    held: "키가 들어 있는 것처럼 보여서 보류했습니다. 원본 머신에 남습니다. 키를 빼거나 파일을 제외한 뒤 다시 확인하면 옮길 수 있습니다:",
    heldRow: (path, where, why) => `${path}(${where}): ${why}`,
    heldKey: "키가 들어 있는 것처럼 보임",
    heldUnread: "키가 있는지 확인하기엔 너무 큼",
    heldPatch: "바뀐 부분",
    heldFile: "새 파일",
    left: "제외한 것(조용히 빠지지 않도록 여기에 표시합니다):",
    leftRow: (path, why) => `${path}: ${why}`,
    leftWhy: {
      repository: "독립된 프로젝트",
      lane: "레인의 폴더",
      link: "링크",
      special: "일반 파일이 아님",
      name: "이 이동으로 옮길 수 없는 이름",
    },
    never: "절대 이동하지 않는 것: git이 무시하는 파일(.env 등), git 자체의 설정과 훅, 레인 폴더, 앱 자체의 기록.",
    submodules: "서브모듈은 옮기지 않습니다. 다른 머신에서 git submodule update를 실행하세요.",
    target: "이동할 곳",
    targetChoose: "머신 선택",
    targetNone: "지금 이동할 수 있는 다른 머신이 없습니다. Work 권한이 있는 다른 페어링된 머신이 온라인이어야 합니다.",
    folder: "그 머신의 새 폴더",
    folderHelp: (name) => `아직 없는 폴더로, 그 머신의 홈 안에 있는 폴더의 한 단계 아래입니다. ~/로 시작해 쓰세요(예: ~/Developer/${name}).`,
    folderInvalid: "제어 문자가 없는 1024바이트 이내의 폴더 이름을 입력해 주세요.",
    touch: "위 목록 그대로에 대해 대상 머신이 먼저, 그다음 원본 머신이 패스키 확인을 요구합니다.",
    review: "이동 내용 확인",
    confirmTitle: "프로젝트 복사 확인",
    confirmBody: (project, source, target, folder, branches, size) => `${project}(브랜치 ${branches}개, 약 ${size})을(를) ${source}에서 ${target}의 ${folder}(으)로 복사합니다. 어느 쪽에서도 아무것도 삭제되지 않습니다.`,
    confirmDigest: (fingerprint) => `계획 확인 코드: ${fingerprint}`,
    confirmMove: "확인하고 이동",
    confirmBack: "뒤로",
    confirmPasskey: (machine) => `${machine} 패스키 확인`,
    passkeyWaiting: (machine) => `${machine}의 패스키 확인이 필요합니다. 계속하려면 확인 버튼을 눌러 주세요.`,
    cancel: "취소",
    again: "다시 확인",
    moving: (done, total) => `이동 중: ${done} / ${total}`,
    stageOpeningTarget: (target) => `${target}에서 패스키 확인을 기다리는 중입니다.`,
    stageOpeningSource: (source) => `${source}에서 패스키 확인을 기다리는 중입니다.`,
    stageStreaming: (percent) => `프로젝트 파일 복사 중: ${percent}% 완료.`,
    done: (name, target, source) => `이동했습니다. ${name}이(가) ${target}에 있습니다. ${source}의 사본은 그대로입니다.`,
    stopped: (target) => `중단했습니다. ${target}에는 아무것도 만들어지지 않았습니다.`,
    stoppedUncertain: (target) => `${target}의 결과를 확인하기 전에 중단되었습니다. 다시 시도하기 전에 ${target}을(를) 확인해 주세요.`,
    why: (reason) => `이동하지 못했습니다: ${reason}`,
    whyMap: {
      level: "이 기기는 두 머신 모두에서 Work 권한을 갖고 있지 않습니다",
      notOffered: "그 머신은 이동을 받도록 설정되어 있지 않습니다",
      noProject: "Manut AI가 원본 머신에서 그 프로젝트를 목록에 두고 있지 않습니다",
      sameMachine: "원본 머신과 대상 머신은 같을 수 없습니다",
      changed: "목록을 본 뒤에 프로젝트나 계획이 바뀌었습니다. 다시 확인해 주세요",
      tooLarge: "현재 연결 한도에 비해 너무 큽니다(릴레이는 256 MB, 직접 연결은 4 GB까지)",
      exists: "그 폴더는 이미 있습니다. 아직 없는 폴더를 지정해 주세요",
      outsideHome: "그 폴더는 그 머신 사용자의 홈 폴더 안에 있지 않습니다",
      badPath: "그 머신에서 쓸 수 있는 폴더 이름이 아닙니다",
      noParent: "그 상위 폴더가 없습니다",
      inRepository: "그 폴더는 다른 프로젝트 안에 있습니다",
      busy: "이미 다른 이동이나 패스키 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요",
      diskCritical: "그 디스크가 거의 가득 찼습니다",
      configRisk: "프로젝트의 git 설정에 git이 실행할 프로그램이 지정되어 있어서 읽지 않습니다",
      lane: "이 폴더는 레인의 폴더라서 절대 이동하지 않습니다",
      detached: "체크아웃된 브랜치가 없습니다. 먼저 브랜치를 체크아웃해 주세요",
      noCommits: "프로젝트에 아직 커밋이 없습니다",
      notGit: "이 폴더는 git 프로젝트의 루트가 아닙니다",
      tooMany: "변경되거나 새로 생긴 파일이 너무 많습니다. 먼저 일부를 커밋하거나 무시해 주세요",
      oddName: "변경된 파일의 이름이나 종류를 이 이동으로는 옮길 수 없습니다. 먼저 커밋해 주세요",
      hash: "일부가 바뀌었거나 순서가 어긋나 도착해서 아무것도 만들지 않았습니다",
      passkey: "패스키가 제때 승인되지 않았습니다",
      noAnswer: "머신이 오프라인이거나 응답하지 않았습니다",
      cancelled: "직접 중단했습니다",
      other: "문제가 생겼고 아무것도 만들지 않았습니다",
    },
  },
  zh: {
    title: "将项目移动到另一台机器",
    open: "移动项目",
    close: "关闭",
    intro: (source) => `将项目从 ${source} 复制到另一台机器。两边都不会删除任何内容：${source} 上的副本会一直保留，直到你自己删除。`,
    project: "项目",
    projectChoose: "选择一个项目",
    reading: "正在读取将要移动的内容...",
    branches: "分支",
    branchCurrent: (name) => `${name}：已检出，一定会移动`,
    branchBase: (name) => `${name}：基础分支`,
    patch: (n, size) => `尚未提交的更改（git 跟踪的文件）：${n} 个文件，${size}`,
    files: (n, size) => `git 不忽略的新文件：${n} 个文件，${size}`,
    remote: (address) => `远程地址（不含用户名和密码）：${address}`,
    noRemote: "不会带走远程地址：项目没有，或没有可以安全带走的地址。",
    size: (size) => `总共约 ${size}`,
    relayLimit: (limit) => `当前线路上限：最多 ${limit}`,
    overLimit: (size, limit) => `该项目约 ${size}，超出当前线路上限（${limit}）。请减少所选分支，或如果正在使用中继，请改用直接连接。`,
    held: "因为看起来含有密钥，这些已被扣下并留在源机器。取出密钥或排除文件后重新查看，即可移动：",
    heldRow: (path, where, why) => `${path}（${where}）：${why}`,
    heldKey: "看起来含有密钥",
    heldUnread: "太大，无法检查是否含有密钥",
    heldPatch: "更改内容",
    heldFile: "新文件",
    left: "未带走的内容（在此列出，不会悄悄丢掉）：",
    leftRow: (path, why) => `${path}：${why}`,
    leftWhy: {
      repository: "自成一体的项目",
      lane: "lane 的文件夹",
      link: "链接",
      special: "不是普通文件",
      name: "无法带走的名称",
    },
    never: "绝不会移动：git 忽略的文件（如 .env）、git 自己的设置和钩子、lane 文件夹，以及应用自己的记录。",
    submodules: "不会带走子模块。请在另一台机器上运行 git submodule update。",
    target: "移动到",
    targetChoose: "选择一台机器",
    targetNone: "目前没有可接收移动的另一台机器。需要另一台已配对且在线并具有 Work 权限的机器。",
    folder: "那台机器上的新文件夹",
    folderHelp: (name) => `一个尚不存在的文件夹，位于那台机器主文件夹内某个文件夹的下一级，从 ~/ 开始写（例如 ~/Developer/${name}）。`,
    folderInvalid: "请输入不超过 1024 字节且不含控制字符的文件夹名称。",
    touch: "两台机器都会就上面这份清单要求你验证通行密钥：先验证目标机器，再验证源机器。",
    review: "检查移动内容",
    confirmTitle: "确认复制该项目",
    confirmBody: (project, source, target, folder, branches, size) => `将 ${project}（${branches} 个分支，约 ${size}）从 ${source} 复制到 ${target} 的 ${folder}。两台机器上都不会删除任何内容。`,
    confirmDigest: (fingerprint) => `计划校验：${fingerprint}`,
    confirmMove: "确认并移动",
    confirmBack: "返回",
    confirmPasskey: (machine) => `确认 ${machine} 的通行密钥`,
    passkeyWaiting: (machine) => `需要确认 ${machine} 的通行密钥。请按确认按钮继续。`,
    cancel: "取消",
    again: "重新查看",
    moving: (done, total) => `正在移动：${done} / ${total}`,
    stageOpeningTarget: (target) => `正在等待 ${target} 上的通行密钥确认。`,
    stageOpeningSource: (source) => `正在等待 ${source} 上的通行密钥确认。`,
    stageStreaming: (percent) => `正在复制项目文件：已完成 ${percent}%。`,
    done: (name, target, source) => `已移动。${name} 现在在 ${target} 上。${source} 上的副本保持不变。`,
    stopped: (target) => `已停止。${target} 上没有创建任何内容。`,
    stoppedUncertain: (target) => `在 ${target} 确认结果前已停止。重试前请先检查 ${target}。`,
    why: (reason) => `未能移动：${reason}`,
    whyMap: {
      level: "此设备在两台机器上不都具备 Work 权限",
      notOffered: "那台机器没有设置为接收移动",
      noProject: "Manut AI 没有在源机器上列出该项目",
      sameMachine: "源机器和目标机器不能是同一台",
      changed: "你查看列表之后项目或计划发生了变化，请重新查看",
      tooLarge: "超出当前连接上限（中继最多 256 MB，直接连接最多 4 GB）",
      exists: "那个文件夹已经存在，请换一个不存在的",
      outsideHome: "该文件夹不在那台机器用户的主文件夹之内",
      badPath: "那不是该机器可以使用的文件夹名",
      noParent: "它的上一级文件夹不存在",
      inRepository: "该文件夹在另一个项目之内",
      busy: "那边已有移动或通行密钥操作在进行，请稍后再试",
      diskCritical: "那块磁盘几乎已满",
      configRisk: "项目的 git 设置里指定了 git 会运行的程序，所以不会读取它",
      lane: "这是一个 lane 的文件夹，不会被移动",
      detached: "那里没有检出任何分支，请先检出一个",
      noCommits: "项目还没有任何提交",
      notGit: "这个文件夹不是 git 项目的根目录",
      tooMany: "更改或新增的文件太多，请先提交或忽略其中一部分",
      oddName: "有个已更改的文件的名称或类型无法移动，请先提交它",
      hash: "有一部分到达时已被改动或顺序错乱，所以没有创建任何内容",
      passkey: "通行密钥没有及时被接受",
      noAnswer: "机器离线或没有回应",
      cancelled: "你已停止",
      other: "出了问题，没有创建任何内容",
    },
  },
};

/** Selects the move-project dictionary for a BCP 47 locale tag, falling back to English. */
export function moveWordsFor(locale: string | null | undefined): MoveWords {
  const base = locale?.trim().toLowerCase().split(/[-_]/)[0];
  if (base === "th" || base === "ja" || base === "ko" || base === "zh") return moveWords[base];
  return moveWords.en;
}

export type MacStrings = {
  plain: PlainWords;
  preview: typeof previewWords;
  sims: typeof simWords;
  files: typeof fileWords;
  editor: typeof editorWords;
  move: MoveWords;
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
  move: moveWords.en,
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
