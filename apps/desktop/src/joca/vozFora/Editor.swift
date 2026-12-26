// macOS — NÃO VERIFICADO. The text is sent on stdin only. AXSelectedText targets a single editor.
import AppKit
import ApplicationServices

func attr(_ item: AXUIElement, _ key: CFString) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(item, key, &value) == .success ? value : nil
}

func current() -> (String, AXUIElement, AXUIElement)? {
    guard AXIsProcessTrusted(), let app = NSWorkspace.shared.frontmostApplication else { return nil }
    let root = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(root, 0.3)
    guard let name = app.localizedName,
          let win = attr(root, kAXFocusedWindowAttribute as CFString),
          let field = attr(root, kAXFocusedUIElementAttribute as CFString),
          CFGetTypeID(win) == AXUIElementGetTypeID(),
          CFGetTypeID(field) == AXUIElementGetTypeID() else { return nil }
    let editor = field as! AXUIElement
    let role = attr(editor, kAXRoleAttribute as CFString) as? String
    guard role == "AXTextField" || role == "AXTextArea",
          let subrole = attr(editor, kAXSubroleAttribute as CFString) as? String,
          subrole != "AXSecureTextField" else { return nil }
    var writable = DarwinBoolean(false)
    guard AXUIElementIsAttributeSettable(editor, kAXSelectedTextAttribute as CFString, &writable) == .success,
          writable.boolValue else { return nil }
    return (name, win as! AXUIElement, editor)
}

// Two dictations in a row are two sentences. Only what this program pasted is remembered.
var last: (AXUIElement, Character)?
func spaced(_ field: AXUIElement, _ text: String) -> String {
    guard let (box, ending) = last, CFEqual(box, field), let first = text.first,
          !first.isWhitespace, !ending.isWhitespace else { return text }
    let opens = "([{\u{00AB}\u{201C}\u{2018}\u{00BF}\u{00A1}".contains(first)
    let code = first.unicodeScalars.first!.value
    // Chinese, Japanese and Thai write sentences without spaces.
    let joined = (0xE00...0xE7F).contains(code) || (0x3000...0x9FFF).contains(code) || (0xF900...0xFAFF).contains(code) || code >= 0xFF00
    return joined || (first.isPunctuation && !opens) ? text : " " + text
}

var saved: [String: (String, AXUIElement, AXUIElement)] = [:]
func reply(_ line: String) -> String {
    let parts = line.components(separatedBy: " ")
    if parts[0] == "ready" { return "ready" }
    if parts[0] == "forget", parts.count == 2 { saved.removeValue(forKey: parts[1]); return "" }
    guard let active = current() else { return "" }
    if line == "focus" {
        if saved.count >= 64 { saved.removeAll() }
        let id = UUID().uuidString
        saved[id] = active
        return Data(active.0.utf8).base64EncodedString() + " " + id + " 0"
    }
    guard parts.count == 3, parts[0] == "insert",
          let start = saved.removeValue(forKey: parts[1]),
          CFEqual(active.1, start.1), CFEqual(active.2, start.2),
          let bytes = Data(base64Encoded: parts[2]), let words = String(data: bytes, encoding: .utf8) else { return "" }
    let text = spaced(start.2, words)
    guard AXUIElementSetAttributeValue(start.2, kAXSelectedTextAttribute as CFString, text as CFString) == .success else { return "" }
    if let ending = text.last { last = (start.2, ending) }
    return "pasted"
}
while let line = readLine() {
    print(reply(line))
    fflush(stdout)
}
