// Isolate blocking UI Automation providers and PrintWindow from Electron's message loop.
// The shortcut manager owns RegisterHotKey and polls GetAsyncKeyState only during a press.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Automation.Text;
using System.Windows.Forms;

internal static partial class Editor {
    [StructLayout(LayoutKind.Sequential)]
    struct Gui {
        public int size, flags;
        public IntPtr active, focus, capture, menu, move, caret;
        public Rect rect;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int left, top, right, bottom; }
    delegate void WinEvent(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Gui gui);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr w, int flag);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder name, int size);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr w, int index);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr w);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr w, uint msg, IntPtr undo, string text, uint flags, uint ms, out IntPtr result);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr w, uint msg, IntPtr size, StringBuilder text, uint flags, uint ms, out IntPtr result);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr w, uint msg, IntPtr a, IntPtr b, uint flags, uint ms, out IntPtr result);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr dll, WinEvent callback, uint pid, uint thread, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);

    static int generation;
    static readonly WinEvent changed = Changed;
    static readonly AutoResetEvent moved = new AutoResetEvent(false);
    static bool watching;

    sealed class Target {
        public IntPtr window, field;
        public uint pid, owner;
        public string app, runtime = "", role = "", key = "", name = "", page = "";
        public System.Windows.Rect place;
        public AutomationElement element;
        public bool classic, editable, safe, lines, terminal, web, secret;
        public volatile bool left;
        public long born = Environment.TickCount;
        public int acts;

        /// The same box, or the one that took its place when the page drew itself again.
        public bool Same(Target now) {
            if (left || now == null || window != now.window || pid != now.pid || owner != now.owner ||
                field != now.field || GetForegroundWindow() != window) return false;
            // A chat page keeps one box and changes its label when another conversation opens.
            if (web && name != now.name) return false;
            if (runtime == now.runtime) return true;
            // Opening another conversation also replaces the box. Only a page that did it on its own,
            // with nobody clicking or typing since the dictation began, is trusted.
            if (acts != Volatile.Read(ref Editor.acts)) return false;
            if (!web || role != now.role || key != now.key || page != now.page || Alive(element)) return false;
            return key.Split('|')[0] != "" || place.IntersectsWith(now.place);
        }
        public void Follow(Target now) { runtime = now.runtime; element = now.element; place = now.place; }
    }

    static bool Alive(AutomationElement element) {
        try { return element.Current.ProcessId != 0 && !element.Current.BoundingRectangle.IsEmpty; }
        catch { return false; }
    }

    // Boxes waiting for their words, by the id given to Electron.
    static readonly Dictionary<string, Target> saved = new Dictionary<string, Target>();
    static Target[] Waiting() { lock (saved) return saved.Values.ToArray(); }

    // Pages move the focus by themselves, and programs behind do it too. Only two things mean the
    // person left: another window came to the front, or another box in this window took the focus.
    static void Changed(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time) {
        Interlocked.Increment(ref generation);
        bool look = false;
        foreach (var t in Waiting()) {
            if (type == 3) { if (hwnd != t.window) t.left = true; }
            else if (GetAncestor(hwnd, 2) != t.window) continue;
            else if (t.classic) { if (hwnd != t.field) t.left = true; }
            else look = true;
        }
        if (look) moved.Set();
    }
    static void Watch() {
        while (moved.WaitOne()) {
            try {
                var now = Read();
                if (now == null || !(now.editable || now.secret)) continue;
                foreach (var t in Waiting()) {
                    if (t.classic || t.left || t.window != now.window) continue;
                    lock (t) { if (t.Same(now)) t.Follow(now); else t.left = true; }
                }
            } catch { }
        }
    }

    static Target Read() {
        for (int i = 0; ; i++) {
            int epoch = Volatile.Read(ref generation);
            Target t = null;
            try { t = Look(); } catch { if (i == 3) throw; }
            if (epoch == Volatile.Read(ref generation) && (t == null || GetForegroundWindow() == t.window)) return t;
            if (i == 3) return null;
        }
    }

    static Target Look() {
        var t = new Target { window = GetForegroundWindow(), acts = Volatile.Read(ref acts) };
        var gui = new Gui { size = Marshal.SizeOf(typeof(Gui)) };
        uint thread = GetWindowThreadProcessId(t.window, out t.pid);
        // The old console stops here: it never says whether it is asking for a password.
        if (thread == 0 || !GetGUIThreadInfo(thread, ref gui)) return null;
        t.field = gui.focus != IntPtr.Zero && GetAncestor(gui.focus, 2) == t.window ? gui.focus : t.window;
        GetWindowThreadProcessId(t.field, out t.owner);
        using (var process = Process.GetProcessById((int)t.pid)) t.app = process.ProcessName;
        string cls = Class(t.field), top = Class(t.window);
        t.terminal = top == "CASCADIA_HOSTING_WINDOW_CLASS";
        bool edit = cls == "Edit" || cls.StartsWith("WindowsForms10.EDIT.", StringComparison.Ordinal) ||
            cls == "RichEdit20W" || cls == "RICHEDIT50W" || cls == "RichEditD2DPT";
        int style = GetWindowLong(t.field, -16);
        if (edit && (style == 0 || (style & 0x20) != 0)) { t.secret = true; return t; }
        var element = AutomationElement.FocusedElement;
        if (element == null) return t;
        var info = element.Current;
        if (!info.HasKeyboardFocus || !Inside(element, t)) return t;
        object password = element.GetCurrentPropertyValue(AutomationElement.IsPasswordProperty, true);
        if (!(password is bool) || (bool)password) { t.secret = password is bool; return t; }
        t.element = element;
        t.runtime = string.Join(".", element.GetRuntimeId());
        t.safe = watching && t.runtime.Length > 0;
        t.lines = (style & 4) != 0;
        t.role = info.ControlType.ProgrammaticName;
        t.key = info.AutomationId + "|" + info.ClassName;
        t.place = info.BoundingRectangle;
        t.web = info.FrameworkId == "Chrome" || info.FrameworkId == "Gecko";
        if (t.web) {
            t.name = info.Name;
            t.terminal |= info.ClassName.Contains("xterm-helper-textarea");
        }
        if (!t.safe || !info.IsEnabled || Stronger(t.pid) || (t.owner != t.pid && Stronger(t.owner))) return t;
        object pattern;
        bool value = element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern);
        bool locked = value && ((ValuePattern)pattern).Current.IsReadOnly;
        t.classic = edit && info.NativeWindowHandle == t.field.ToInt32() &&
            (style & 0x2800) == 0 && IsWindowEnabled(t.field) && !locked;
        if (edit && (style & 0x800) != 0) return t;
        t.editable = t.classic || t.terminal || (value ? !locked && Typed(element, info.ControlType) : Writable(element));
        if (t.web && t.editable) t.page = Page(element);
        return t;
    }

    static string Class(IntPtr w) {
        var name = new StringBuilder(160);
        return GetClassName(w, name, name.Capacity) == 0 ? "" : name.ToString();
    }
    static bool Typed(AutomationElement element, ControlType role) {
        object pattern;
        return role == ControlType.Edit || role == ControlType.Document ||
            element.TryGetCurrentPattern(TextPattern.Pattern, out pattern);
    }
    static bool Writable(AutomationElement element) {
        object pattern;
        if (!element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return false;
        object locked = ((TextPattern)pattern).DocumentRange.GetAttributeValue(TextPattern.IsReadOnlyAttribute);
        return locked is bool && !(bool)locked;
    }
    // The page in a WebView belongs to another process: what counts is the window around it.
    static bool Inside(AutomationElement element, Target t) {
        int pid = element.Current.ProcessId;
        if (pid == t.pid || pid == t.owner) return true;
        for (int i = 0; element != null && i < 60; i++, element = TreeWalker.RawViewWalker.GetParent(element)) {
            int handle = element.Current.NativeWindowHandle;
            if (handle == 0) continue;
            if (GetAncestor(new IntPtr(handle), 2) != t.window) return false;
            t.owner = (uint)pid;
            return true;
        }
        return false;
    }
    static string Page(AutomationElement element) {
        var walker = new TreeWalker(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
        var page = walker.GetParent(element);
        object value;
        return page != null && page.TryGetCurrentPattern(ValuePattern.Pattern, out value) ? ((ValuePattern)value).Current.Value : "";
    }

    // Browsers only describe the page after somebody asks once.
    static readonly HashSet<uint> asked = new HashSet<uint>();
    static Target Pin() {
        long until = Environment.TickCount + 1500;
        var t = Read();
        while ((t == null || !t.editable && !t.secret) && Environment.TickCount < until) {
            string cls = Class(GetForegroundWindow());
            if (!cls.StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) && cls != "MozillaWindowClass" &&
                (t == null || t.owner == t.pid) || t != null && asked.Contains(t.owner)) break;
            Thread.Sleep(60);
            var next = Read();
            if (next != null && (t == null || next.window == t.window)) t = next;
        }
        if (t != null) asked.Add(t.owner);
        return t;
    }

    // The name people know ("Google Chrome"). Programs run as administrator only show their process.
    static string Title(Target t) {
        try {
            using (var process = Process.GetProcessById((int)t.pid)) {
                string name = process.MainModule.FileVersionInfo.FileDescription;
                return string.IsNullOrWhiteSpace(name) ? t.app : name.Trim();
            }
        } catch { return t.app; }
    }

    static string Picture(Target t, string excluded) {
        int epoch = Volatile.Read(ref generation);
        if (t == null || !t.safe || !t.Same(t) || string.IsNullOrWhiteSpace(t.app)) return "";
        string title = Title(t);
        if (excluded.Split('\n').Any(x => string.Equals(x.Trim(), t.app, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(x.Trim(), title, StringComparison.OrdinalIgnoreCase))) return "";
        Rect r;
        if (!GetWindowRect(t.window, out r)) return "";
        int w = r.right - r.left, h = r.bottom - r.top;
        if (w < 1 || h < 1 || (long)w * h > 20000000) return "";
        using (var bitmap = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
            using (var g = Graphics.FromImage(bitmap)) {
                var dc = g.GetHdc();
                try { if (epoch != Volatile.Read(ref generation) || !t.Same(t) || !PrintWindow(t.window, dc, 2)) return ""; }
                finally { g.ReleaseHdc(dc); }
            }
            var end = Read();
            if (epoch != Volatile.Read(ref generation) || !t.Same(end) || !end.safe) return "";
            double factor = Math.Min(1, 1200.0 / Math.Max(w,h));
            using (var small = new Bitmap(bitmap, Math.Max(1,(int)(w*factor)), Math.Max(1,(int)(h*factor))))
            using (var stream = new MemoryStream()) {
                small.Save(stream, ImageFormat.Jpeg);
                return stream.Length > 1400000 ? "" : Convert.ToBase64String(stream.ToArray());
            }
        }
    }

    static string Encode(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s)); }
    static string Decode(string s) { return Encoding.UTF8.GetString(Convert.FromBase64String(s)); }

    /// What was in front when a line arrived: it may wait behind a paste before it is answered.
    sealed class Request {
        public string line;
        public IntPtr window = GetForegroundWindow();
        public int acts = Volatile.Read(ref Editor.acts);
        public long at = Environment.TickCount;
        public bool Moved { get { return Environment.TickCount - at > 50 && (window != GetForegroundWindow() || acts != Volatile.Read(ref Editor.acts)); } }
    }

    static string Command(Request request) {
        try { return Answer(request); }
        finally { lock (saved) if (saved.Count == 0) Listen(false); }
    }
    static string Answer(Request request) {
        var parts = request.line.Split(' ');
        if (parts[0] == "ready") return "ready";
        if (parts[0] == "forget") { lock (saved) saved.Remove(parts[1]); return ""; }
        if (parts[0] == "picture") return Picture(Read(), Decode(parts[1]));
        if (parts[0] == "focus") {
            if (request.Moved) return "";
            if (parts.Length > 2) { hotkey = int.Parse(parts[1]); hotkeyJoined = parts[2] == "1"; }
            Listen(true);
            var t = Pin();
            if (t == null) return "";
            string id = "-";
            if (t.editable) lock (saved) {
                if (saved.Count >= 64) saved.Remove(saved.OrderBy(x => x.Value.born).First().Key);
                saved[id = Guid.NewGuid().ToString("N")] = t;
            }
            return Encode(Title(t)) + " " + id + " " + (t.safe ? "1" : "0");
        }
        if (parts[0] != "insert") return "";
        Target start;
        lock (saved) if (!saved.TryGetValue(parts[1], out start)) return "";
        var now = Read();
        string answer = "";
        if (now != null && now.editable && Same(start, now)) answer = Insert(start, now, Decode(parts[2]));
        if (answer != "held") lock (saved) saved.Remove(parts[1]);
        return answer;
    }
    static bool Same(Target start, Target now) { lock (start) return start.Same(now); }

    static string Insert(Target start, Target now, string text) {
        if (text.IndexOf('\0') >= 0) return "";
        text = text.Replace("\r\n", "\n");
        // A line break pasted in a terminal runs the command.
        if (now.terminal) text = new string(text.Select(c => char.IsControl(c) ? ' ' : c).ToArray()).TrimEnd();
        if (!now.classic) return Paste(start, now, text);
        text = Spaced(now, text).Replace("\n", now.lines ? "\r\n" : " ");
        IntPtr result, length, limit;
        // The box would cut a longer text short and still call it inserted.
        if (SendMessageTimeout(now.field, 0xE, IntPtr.Zero, IntPtr.Zero, 0x22, 400, out length) == IntPtr.Zero ||
            SendMessageTimeout(now.field, 0xD5, IntPtr.Zero, IntPtr.Zero, 0x22, 400, out limit) == IntPtr.Zero ||
            (limit.ToInt64() > 0 && length.ToInt64() + text.Length > limit.ToInt64())) return "";
        // EM_REPLACESEL targets this edit only. No keyboard events, clipboard writes or submit.
        if (!Same(start, now) ||
            SendMessageTimeout(now.field, 0xC2, new IntPtr(1), text, 0x22, 400, out result) == IntPtr.Zero) return "";
        Remember(now, text);
        return "pasted";
    }

    static Target last;
    static char ending;
    static void Remember(Target t, string text) { last = t; ending = text[text.Length - 1]; }

    // Two dictations in a row are two sentences. Only a plain edit box is asked for the character
    // before the cursor; anywhere else this knows what it pasted, never what the person wrote.
    static string Spaced(Target now, string text) {
        if (last == null || last.window != now.window || last.field != now.field || last.key != now.key ||
            last.role != now.role || last.name != now.name || (!now.web && last.runtime != now.runtime)) return text;
        char first = text[0], before = ending;
        var kind = char.GetUnicodeCategory(first);
        bool opens = kind == UnicodeCategory.OpenPunctuation || kind == UnicodeCategory.InitialQuotePunctuation ||
            first == '\u00BF' || first == '\u00A1';
        // Chinese, Japanese and Thai write sentences without spaces.
        bool joined = first >= '\u0E00' && first <= '\u0E7F' || first >= '\u3000' && first <= '\u9FFF' || first >= '\uF900' && first <= '\uFAFF' || first >= '\uFF00';
        if (char.IsWhiteSpace(first) || char.IsPunctuation(first) && !opens || joined) return text;
        if (now.classic && !Before(now, ref before) || !now.classic && AtStart(now)) return text;
        return char.IsWhiteSpace(before) ? text : " " + text;
    }
    static bool Before(Target t, ref char before) {
        if (Class(t.field).StartsWith("Rich", StringComparison.OrdinalIgnoreCase)) return !AtStart(t);
        IntPtr at, size;
        if (SendMessageTimeout(t.field, 0xB0, IntPtr.Zero, IntPtr.Zero, 0x22, 400, out at) == IntPtr.Zero) return false;
        int start = (int)(at.ToInt64() & 0xFFFF);
        if (start == 0) return false;
        var text = new StringBuilder(start + 1);
        if (SendMessageTimeout(t.field, 0xD, new IntPtr(start + 1), text, 0x22, 400, out size) == IntPtr.Zero || text.Length < start) return true;
        before = text[start - 1];
        return true;
    }
    static bool AtStart(Target t) {
        try {
            object pattern;
            if (!t.element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return false;
            var text = (TextPattern)pattern;
            var caret = text.GetSelection();
            return caret.Length > 0 && caret[0].CompareEndpoints(TextPatternRangeEndpoint.Start, text.DocumentRange, TextPatternRangeEndpoint.Start) <= 0;
        } catch { return false; }
    }

    [STAThread] static void Main() {
        // Without it, a scaled monitor gives a smaller rectangle and the picture comes out cut.
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        var foreground = SetWinEventHook(3, 3, IntPtr.Zero, changed, 0, 0, 0);
        var focus = SetWinEventHook(0x8005, 0x8005, IntPtr.Zero, changed, 0, 0, 0);
        watching = foreground != IntPtr.Zero && focus != IntPtr.Zero;
        clip = new ClipWindow();
        new Thread(Watch) { IsBackground = true }.Start();
        var requests = new BlockingCollection<Request>();
        new Thread(() => {
            string line;
            while ((line = Console.ReadLine()) != null) requests.Add(new Request { line = line });
            requests.CompleteAdding();
        }) { IsBackground = true }.Start();
        var worker = new Thread(() => {
            foreach (var request in requests.GetConsumingEnumerable()) {
                try { Console.WriteLine(Command(request)); }
                catch { Console.WriteLine(""); }
            }
            Application.Exit();
        });
        worker.IsBackground = true;
        worker.Start();
        Application.Run();
        UnhookWinEvent(focus);
        UnhookWinEvent(foreground);
    }
}
