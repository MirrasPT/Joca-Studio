// Whether the person clicked or typed while a dictation waits. Only a count is kept, never which key.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

internal static partial class Editor {
    [StructLayout(LayoutKind.Sequential)]
    struct RawDevice { public ushort page, usage; public uint flags; public IntPtr window; }
    [DllImport("user32.dll")] static extern bool RegisterRawInputDevices(RawDevice[] devices, uint count, uint size);
    [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint command, byte[] data, ref uint size, uint header);

    static readonly IntPtr ours = new IntPtr(0x4A4F4341);
    static readonly HashSet<int> down = new HashSet<int>();
    static readonly int[] modifiers = { 0x10, 0x11, 0x12, 0x5B, 0x5C, 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5 };
    static int acts, hotkey;
    static bool hotkeyJoined, listening;

    static void Listen(bool on) {
        if (on == listening) return;
        // Mouse, keyboard, pen and touch.
        var devices = new[] { new[] { 1, 2 }, new[] { 1, 6 }, new[] { 13, 2 }, new[] { 13, 4 } }.Select(x => new RawDevice {
            page = (ushort)x[0], usage = (ushort)x[1], flags = on ? 0x100u : 1u, window = on ? clip.Handle : IntPtr.Zero }).ToArray();
        if (on) lock (down) { down.Clear(); for (int key = 1; key < 255; key++) if (GetAsyncKeyState(key) < 0) down.Add(key); }
        bool done = RegisterRawInputDevices(devices, (uint)devices.Length, (uint)Marshal.SizeOf(typeof(RawDevice)));
        listening = on && done;
        // Unable to hear them, no replaced box can be trusted.
        if (on && !done) Interlocked.Increment(ref acts);
    }

    static void Heard(IntPtr input) {
        const int header = 24;
        uint size = 0;
        GetRawInputData(input, 0x10000003, null, ref size, header);
        var data = new byte[size];
        if (size < header + 16 || GetRawInputData(input, 0x10000003, data, ref size, header) != data.Length) return;
        int type = BitConverter.ToInt32(data, 0);
        // The wheel and plain movement are not a choice of place.
        if (type == 0) { if ((BitConverter.ToUInt16(data, header + 4) & 0x3FF) != 0) Interlocked.Increment(ref acts); }
        else if (type == 1) Typed(BitConverter.ToUInt16(data, header + 6), (data[header + 2] & 1) != 0, BitConverter.ToUInt32(data, header + 12));
        else Interlocked.Increment(ref acts);
    }

    static void Typed(int key, bool up, uint extra) {
        if (extra == (uint)ours.ToInt32()) return;
        lock (down) {
            if (up) { down.Remove(key); return; }
            // A key held down repeats; the shortcut that dictates may be held the whole time.
            if (!down.Add(key) || key >= 255 || modifiers.Contains(key)) return;
        }
        if (key == hotkey && Held() == hotkeyJoined) return;
        Interlocked.Increment(ref acts);
    }
}
