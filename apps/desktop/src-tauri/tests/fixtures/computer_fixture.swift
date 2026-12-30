import AppKit
import Foundation

// Small deterministic macOS AppKit fixture app used ONLY by computer-use tests on macOS:
// - `--rich-text` (default): runs as an `.accessory` background process (never activates, never steals focus, no Dock
//   icon) holding an editable rich-text `NSTextView` (Thai tone marks, astral emoji, one bold word, preset selection),
//   a non-editable non-selectable `NSTextField`, and a non-editable selectable `NSTextField`.
// - `--shortcut-proof [--activate]`: exposes `File > Save… (Cmd+S)` and `Edit > Select All (Cmd+A)` in its menu bar
//   and a focused `NSTextField` handling `Return`, logging every received menu action, Return submission, and `keyDown`
//   event on `DUMP`. Responds to `DUMP` / `QUIT` lines on stdin with JSON on stdout.

final class FixtureDelegate: NSObject, NSApplicationDelegate, NSTextFieldDelegate {
    let richMode: Bool
    let activateOnLaunch: Bool
    var window: NSWindow?
    var textView: NSTextView?
    var lockedField: NSTextField?
    var readonlySelectableField: NSTextField?
    var inputField: NSTextField?
    var saveMenuCount = 0
    var returnCount = 0
    var keyEvents: [[String: Any]] = []
    var menuEvents: [String] = []
    var monitor: Any?

    init(richMode: Bool, activateOnLaunch: Bool) {
        self.richMode = richMode
        self.activateOnLaunch = activateOnLaunch
    }

    func installMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit ComputerFixture", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        let fileItem = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        let saveItem = NSMenuItem(title: "Save…", action: #selector(handleSave(_:)), keyEquivalent: "s")
        saveItem.keyEquivalentModifierMask = [.command]
        saveItem.target = self
        fileMenu.addItem(saveItem)
        fileItem.submenu = fileMenu
        main.addItem(fileItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        main.addItem(editItem)

        NSApp.mainMenu = main
    }

    @objc func handleSave(_ sender: Any?) {
        saveMenuCount += 1
        menuEvents.append("File > Save…")
    }

    @objc func handleFieldReturn(_ sender: Any?) {
        returnCount += 1
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            returnCount += 1
            return true
        }
        return false
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenu()

        let rect = NSRect(x: 20, y: 20, width: 380, height: 260)
        let w = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        w.title = "ComputerFixture"
        w.isReleasedWhenClosed = false

        let root = NSView(frame: NSRect(x: 0, y: 0, width: 380, height: 260))
        if richMode {
            let scroll = NSScrollView(frame: NSRect(x: 16, y: 92, width: 348, height: 152))
            scroll.hasVerticalScroller = true
            let tv = NSTextView(frame: NSRect(x: 0, y: 0, width: 348, height: 152))
            tv.isRichText = true
            tv.isEditable = true
            tv.isSelectable = true
            tv.setAccessibilityIdentifier("rich-editor")
            tv.setAccessibilityLabel("Rich Draft")

            let regular = NSFont.systemFont(ofSize: 13)
            let bold = NSFont.boldSystemFont(ofSize: 13)
            let content = NSMutableAttributedString()
            // Thai tone marks + astral emoji (2 UTF-16 code units) before AND after the single bold word.
            content.append(NSAttributedString(string: "ผู้ใหญ่ 🚀 ", attributes: [.font: regular]))
            content.append(NSAttributedString(string: "สำคัญ", attributes: [.font: bold]))
            content.append(NSAttributedString(string: " 🎉 บันทึก", attributes: [.font: regular]))
            tv.textStorage?.setAttributedString(content)
            tv.setSelectedRange(NSRange(location: 0, length: 7))

            scroll.documentView = tv
            root.addSubview(scroll)
            self.textView = tv

            let locked = NSTextField(frame: NSRect(x: 16, y: 52, width: 348, height: 24))
            locked.stringValue = "Locked note"
            locked.isEditable = false
            locked.isSelectable = false
            locked.isBezeled = true
            locked.setAccessibilityIdentifier("locked-field")
            locked.setAccessibilityLabel("Locked Field")
            root.addSubview(locked)
            self.lockedField = locked

            let roSel = NSTextField(frame: NSRect(x: 16, y: 16, width: 348, height: 24))
            roSel.stringValue = "Selectable only"
            roSel.isEditable = false
            roSel.isSelectable = true
            roSel.isBezeled = true
            roSel.setAccessibilityIdentifier("readonly-selectable")
            roSel.setAccessibilityLabel("Readonly Selectable Field")
            root.addSubview(roSel)
            self.readonlySelectableField = roSel
        } else {
            let field = NSTextField(frame: NSRect(x: 16, y: 120, width: 348, height: 26))
            field.stringValue = "Draft"
            field.isEditable = true
            field.isSelectable = true
            field.target = self
            field.action = #selector(handleFieldReturn(_:))
            field.delegate = self
            field.setAccessibilityIdentifier("shortcut-field")
            field.setAccessibilityLabel("Shortcut Field")
            root.addSubview(field)
            self.inputField = field
            w.initialFirstResponder = field

            monitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { [weak self] ev in
                guard let self = self else { return ev }
                self.keyEvents.append([
                    "keyCode": Int(ev.keyCode),
                    "chars": ev.charactersIgnoringModifiers ?? "",
                    "modifiers": ev.modifierFlags.intersection(.deviceIndependentFlagsMask).rawValue,
                    "isActive": NSApp.isActive,
                ])
                return ev
            }
        }

        w.contentView = root
        if activateOnLaunch {
            w.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            if let field = self.inputField {
                w.makeFirstResponder(field)
            }
        } else {
            w.orderBack(nil)
            if let field = self.inputField {
                w.makeFirstResponder(field)
            }
        }
        self.window = w

        emitLine("READY \(ProcessInfo.processInfo.processIdentifier)")
        startCommandLoop()
    }

    func emitLine(_ line: String) {
        if let data = (line + "\n").data(using: .utf8) {
            FileHandle.standardOutput.write(data)
        }
    }

    func dumpState() {
        var payload: [String: Any] = [
            "isActive": NSApp.isActive,
            "saveMenuCount": saveMenuCount,
            "returnCount": returnCount,
            "menuEvents": menuEvents,
            "keyEvents": keyEvents,
        ]
        if let tv = textView, let storage = tv.textStorage {
            let full = storage.string as NSString
            var boldRuns: [[String: Any]] = []
            var pos = 0
            while pos < full.length {
                var eff = NSRange(location: 0, length: 0)
                let font = storage.attribute(.font, at: pos, effectiveRange: &eff) as? NSFont
                if let f = font, f.fontDescriptor.symbolicTraits.contains(.bold) {
                    boldRuns.append([
                        "location": eff.location,
                        "length": eff.length,
                        "text": full.substring(with: eff),
                    ])
                }
                pos = eff.location + max(eff.length, 1)
            }
            let sel = tv.selectedRange()
            payload["text"] = storage.string
            payload["boldRuns"] = boldRuns
            payload["selectedRange"] = [sel.location, sel.length]
        }
        if let lf = lockedField {
            payload["lockedField"] = lf.stringValue
        }
        if let rf = readonlySelectableField {
            payload["readonlySelectableField"] = rf.stringValue
        }
        if let f = inputField {
            payload["inputField"] = f.stringValue
        }
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
           let str = String(data: data, encoding: .utf8) {
            emitLine(str)
        }
    }

    func startCommandLoop() {
        DispatchQueue.global(qos: .userInitiated).async {
            while let line = readLine() {
                let cmd = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if cmd == "DUMP" {
                    DispatchQueue.main.sync { self.dumpState() }
                } else if cmd == "QUIT" {
                    DispatchQueue.main.async { NSApp.terminate(nil) }
                    return
                }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
}

let args = CommandLine.arguments
let shortcutProof = args.contains("--shortcut-proof")
let activate = args.contains("--activate")
let app = NSApplication.shared
// `.accessory` never steals focus or adds a Dock icon; only `--activate` switches to `.regular`.
app.setActivationPolicy(activate ? .regular : .accessory)
let delegate = FixtureDelegate(richMode: !shortcutProof, activateOnLaunch: activate)
app.delegate = delegate
app.run()
