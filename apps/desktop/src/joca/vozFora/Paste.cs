// Ctrl+V for boxes that are not classic edits: browsers, Electron, Word, WinUI, terminals.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Automation.Text;
using System.Windows.Forms;

internal static partial class Editor {
    // INPUT is 40 bytes on x64, including its largest union member.
    [StructLayout(LayoutKind.Explicit, Size = 40)]
    struct Input {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public ushort key;
        [FieldOffset(12)] public uint flags;
        [FieldOffset(24)] public IntPtr extra;
    }
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] input, int size);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern bool EmptyClipboard();
    [DllImport("user32.dll", SetLastError=true)] static extern uint EnumClipboardFormats(uint previous);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
    [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint format, IntPtr data);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] static extern IntPtr GetOpenClipboardWindow();
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
    [DllImport("user32.dll")] static extern IntPtr CopyImage(IntPtr image, uint type, int w, int h, uint flags);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr item);
    [DllImport("gdi32.dll")] static extern IntPtr CopyEnhMetaFile(IntPtr picture, IntPtr file);
    [DllImport("gdi32.dll")] static extern bool DeleteEnhMetaFile(IntPtr picture);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr data);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr size);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr data, int size, out int used);
    [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
    [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);

    static int Level(uint pid) {
        IntPtr process = OpenProcess(0x1000, false, pid), token = IntPtr.Zero, data = Marshal.AllocHGlobal(256);
        int used;
        try {
            if (process == IntPtr.Zero || !OpenProcessToken(process, 8, out token) ||
                !GetTokenInformation(token, 25, data, 256, out used)) return -1;
            IntPtr sid = Marshal.ReadIntPtr(data);
            return Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)Marshal.ReadByte(GetSidSubAuthorityCount(sid)) - 1));
        } finally {
            Marshal.FreeHGlobal(data);
            if (token != IntPtr.Zero) CloseHandle(token);
            if (process != IntPtr.Zero) CloseHandle(process);
        }
    }
    static readonly int own = Level((uint)Process.GetCurrentProcess().Id);
    // Windows drops keys sent to a program that runs as administrator, without telling.
    static bool Stronger(uint pid) { int level = Level(pid); return level < 0 || level > own; }

    static ClipWindow clip;
    /// Owns the temporary text on the thread with the message loop, and hears who reads it.
    sealed class ClipWindow : NativeWindow {
        public volatile string text;
        public volatile bool read, lost;
        /// Who read it. Zero when Windows does not say.
        public uint reader;
        public ClipWindow() { CreateHandle(new CreateParams { Parent = new IntPtr(-3) }); }
        protected override void WndProc(ref Message m) {
            if (m.Msg == 0xFF) Heard(m.LParam);
            if (m.Msg == 0x305 && m.WParam.ToInt64() == 13 && text != null) {
                if (GetWindowThreadProcessId(GetOpenClipboardWindow(), out reader) == 0) reader = 0;
                IntPtr data = Memory(Encoding.Unicode.GetBytes(text + "\0"));
                if (SetClipboardData(13, data) == IntPtr.Zero) GlobalFree(data);
                read = true;
                return;
            }
            if (m.Msg == 0x307) lost = true;
            base.WndProc(ref m);
        }
    }

    static IntPtr Memory(byte[] bytes) {
        IntPtr data = GlobalAlloc(0x42, new UIntPtr((uint)Math.Max(1, bytes.Length)));
        IntPtr at = GlobalLock(data);
        if (at == IntPtr.Zero) throw new OutOfMemoryException();
        Marshal.Copy(bytes, 0, at, bytes.Length);
        GlobalUnlock(data);
        return data;
    }
    static bool OpenClip(int tries = 20) {
        for (int i = 0; i < tries; i++) { if (OpenClipboard(clip.Handle)) return true; Thread.Sleep(10); }
        return false;
    }

    static readonly uint
        hidden = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing"),
        history = RegisterClipboardFormat("CanIncludeInClipboardHistory"),
        cloud = RegisterClipboardFormat("CanUploadToCloudClipboard"),
        contents = RegisterClipboardFormat("FileContents");
    // Office offers these to embed or link the document itself, and only through OLE. The cells or
    // the text are in the other formats.
    static readonly HashSet<uint> embedded = new HashSet<uint>(new[] { "Embed Source", "Embedded Object", "Link Source", "Link Source Descriptor", "Object Descriptor", "ObjectLink", "OwnerLink", "Native" }.Select(RegisterClipboardFormat));
    // Standard formats held in plain memory, SYLK and DIF from spreadsheets included.
    static readonly HashSet<uint> plain = new HashSet<uint> { 1, 4, 5, 6, 7, 8, 11, 12, 13, 15, 16, 17 };

    /// Everything on the clipboard, in order. Null when one of the formats cannot be kept.
    static List<KeyValuePair<uint, object>> Keep() {
        var formats = new List<uint>();
        for (uint id = 0; (id = EnumClipboardFormats(id)) != 0;) formats.Add(id);
        var kept = new List<KeyValuePair<uint, object>>();
        bool picture = formats.Contains(8) || formats.Contains(17), whole = false;
        long total = 0;
        try {
            foreach (uint id in formats) {
                // Windows makes these again from the others.
                if ((id == 2 || id == 9) && picture || id == 3 && formats.Contains(14)) continue;
                IntPtr data = GetClipboardData(id), copy;
                if (id == 2 || id == 14) {
                    if (data == IntPtr.Zero) return null;
                    copy = id == 2 ? CopyImage(data, 0, 0, 0, 0) : CopyEnhMetaFile(data, IntPtr.Zero);
                    if (copy == IntPtr.Zero) return null;
                    kept.Add(new KeyValuePair<uint, object>(id, copy));
                    continue;
                }
                if (id < 0xC000 && !plain.Contains(id)) return null;
                if (data == IntPtr.Zero) {
                    if (embedded.Contains(id)) continue;
                    // Announced without data: normal in a marker, and in files that CF_HDROP already names.
                    if (id != hidden && !(id == contents && formats.Contains(15))) return null;
                    kept.Add(new KeyValuePair<uint, object>(id, null));
                    continue;
                }
                long size = (long)GlobalSize(data).ToUInt64();
                if ((total += size) > 256000000 || size == 0) return null;
                var bytes = new byte[size];
                IntPtr at = GlobalLock(data);
                if (at == IntPtr.Zero) return null;
                try { Marshal.Copy(at, bytes, 0, bytes.Length); } finally { GlobalUnlock(data); }
                kept.Add(new KeyValuePair<uint, object>(id, bytes));
            }
            whole = true;
            return kept;
        } finally { if (!whole) Free(kept); }
    }
    static void Free(List<KeyValuePair<uint, object>> kept) {
        foreach (var item in kept) if (item.Value is IntPtr) {
            if (item.Key == 2) DeleteObject((IntPtr)item.Value); else DeleteEnhMetaFile((IntPtr)item.Value);
        }
        kept.Clear();
    }

    static bool Restore(List<KeyValuePair<uint, object>> kept, uint sequence) {
        try {
            // A clipboard manager can hold it for a while; what the person had copied is worth the wait.
            if (!OpenClip(200)) return false;
            try {
                // Somebody copied something meanwhile: that is what they expect to paste next.
                if (clip.lost || GetClipboardOwner() != clip.Handle || !clip.read && GetClipboardSequenceNumber() != sequence) return true;
                if (!EmptyClipboard()) return false;
                bool whole = true;
                for (int i = 0; i < kept.Count; i++) {
                    var item = kept[i];
                    if (item.Value == null) { SetClipboardData(item.Key, IntPtr.Zero); continue; }
                    IntPtr data = item.Value is IntPtr ? (IntPtr)item.Value : Memory((byte[])item.Value);
                    if (SetClipboardData(item.Key, data) != IntPtr.Zero) { if (item.Value is IntPtr) kept.RemoveAt(i--); }
                    else { whole = false; if (!(item.Value is IntPtr)) GlobalFree(data); }
                }
                return whole;
            } finally { CloseClipboard(); }
        } finally { clip.text = null; Free(kept); }
    }

    static bool Held() { return new[] { 0x10, 0x11, 0x12, 0x5B, 0x5C }.Any(key => GetAsyncKeyState(key) < 0); }
    static Input Key(ushort key, uint flags) { return new Input { type = 1, key = key, flags = flags }; }

    /// "pasted", "unrestored" when it was but the clipboard could not be put back, "unsure" when the program took the text but the box does not show it, "held" while
    /// the person has a modifier down (the keys would join into another shortcut), or "" to copy.
    static string Paste(Target start, Target now, string text) {
        if (Held()) return "held";
        List<KeyValuePair<uint, object>> kept = null;
        uint sequence = 0;
        string answer = "";
        try { answer = Send(start, now, text, ref kept, ref sequence); }
        finally {
            // Without the old contents another try would keep our own text as if it were theirs.
            if (kept != null && !Restore(kept, sequence)) answer = answer == "pasted" ? "unrestored" : answer == "held" ? "" : answer;
        }
        return answer;
    }
    static string Send(Target start, Target now, string text, ref List<KeyValuePair<uint, object>> held, ref uint sequence) {
        text = Spaced(now, text);
        var clock = Stopwatch.StartNew();
        if (!OpenClip()) return "";
        try {
            var kept = Keep();
            // A program that takes this long to hand over what it copied would outlast the answer.
            if (kept == null || clock.ElapsedMilliseconds > 1500 || !EmptyClipboard()) { if (kept != null) Free(kept); return ""; }
            held = kept;
            clip.reader = 0;
            clip.read = clip.lost = false;
            clip.text = text.Replace("\n", "\r\n");
            SetClipboardData(hidden, Memory(new byte[4]));
            SetClipboardData(history, Memory(new byte[4]));
            SetClipboardData(cloud, Memory(new byte[4]));
            SetClipboardData(13, IntPtr.Zero);
        } finally { CloseClipboard(); }
        sequence = GetClipboardSequenceNumber();
        var end = Read();
        if (end == null || !end.editable || !Same(start, end) || clip.lost) return "";
        if (Held()) return "held";
        var keys = new[] { Key(0x11, 0), Key(0x56, 0), Key(0x56, 2), Key(0x11, 2) };
        for (int i = 0; i < keys.Length; i++) keys[i].extra = ours;
        bool early = clip.read;
        if (SendInput(4, keys, Marshal.SizeOf(typeof(Input))) != 4) return "";
        string answer = "";
        clock.Restart();
        while (clock.ElapsedMilliseconds < 1500) {
            Thread.Sleep(15);
            if (!clip.read) continue;
            answer = "unsure";
            // A terminal writes what it reads, so its own read is enough. A clipboard manager reads
            // too: then only the screen can tell, and the text stays up for the terminal to take.
            bool taken = !early && (clip.reader == 0 || clip.reader == end.pid || clip.reader == end.owner);
            if (end.terminal && taken || Shows(end, text)) { answer = "pasted"; break; }
        }
        if (answer == "pasted") Remember(end, text);
        return answer;
    }

    static string Tight(string text) { return new string(text.Where(c => !char.IsWhiteSpace(c) && c != '\u200B' && c != '\uFFFC').ToArray()); }
    /// Is what was just pasted right before the cursor? The answer is all that leaves this function.
    static bool Shows(Target t, string text) {
        try {
            object pattern;
            string end = Tight(text);
            if (end.Length > 24) end = end.Substring(end.Length - 24);
            if (t.element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) {
                var caret = ((TextPattern)pattern).GetSelection();
                if (caret.Length > 0) {
                    var range = caret[0].Clone();
                    range.MoveEndpointByRange(TextPatternRangeEndpoint.Start, range, TextPatternRangeEndpoint.End);
                    range.MoveEndpointByUnit(TextPatternRangeEndpoint.Start, TextUnit.Character, -Math.Min(text.Length, 40));
                    if (Tight(range.GetText(200)).EndsWith(end, StringComparison.Ordinal)) return true;
                }
            }
            return t.element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern) &&
                Tight(((ValuePattern)pattern).Current.Value).Contains(Tight(text));
        } catch { return false; }
    }
}
