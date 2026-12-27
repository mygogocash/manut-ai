import AppKit
import Foundation

// Small deterministic macOS AppKit fixture app used ONLY by computer-use tests on macOS:
// runs as an `.accessory` background process (never activates, never steals focus, no Dock icon) holding:
// - an editable rich-text `NSTextView` (Thai tone marks, astral emoji, one bold word, preset selection),
// - a non-editable, non-selectable `NSTextField` (neither `AXSelectedTextRange` nor `AXSelectedText` settable), and
// - a non-editable, selectable `NSTextField` (`AXSelectedTextRange` settable, `AXSelectedText` NOT settable).
// Responds to `DUMP` / `QUIT` lines on stdin with JSON on stdout.

final class FixtureDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow?
    var textView: NSTextView?
    var lockedField: NSTextField?
    var readonlySelectableField: NSTextField?

    func applicationDidFinishLaunching(_ notification: Notification) {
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
        // Preset person's selection on the full grapheme-aligned word "ผู้ใหญ่" (UTF-16 0..7) so tests prove
        // `type_text` restores the exact selection after inserting at the end.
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

        w.contentView = root
        // Keep behind all owner windows and never activate.
        w.orderBack(nil)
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
            // Stdin closed: exit immediately so no fixture process is ever left behind.
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
}

let app = NSApplication.shared
// `.accessory` never steals focus or adds a Dock icon.
app.setActivationPolicy(.accessory)
let delegate = FixtureDelegate()
app.delegate = delegate
app.run()
