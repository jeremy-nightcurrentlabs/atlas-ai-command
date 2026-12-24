// Atlas's small helper that tells about the graphics cards of a Windows PC. Atlas starts it once and asks it a line at
// a time, because starting a program for every measurement would cost too much. It ends when Atlas closes its input,
// so it can never outlive Atlas. It needs no special rights and changes nothing.
//
// Lines in:   find                     every card Windows can draw with
//             read <luid> [temp]       memory in use by all programs, and how warm that card is if asked
// Lines out:  tab separated, then a line "end". A line "error<tab>why" when something could not be done.
//
// Where the numbers come from (all documented by Microsoft):
//   DXGI IDXGIFactory1::EnumAdapters1 and DXGI_ADAPTER_DESC1   name, maker, memory, and the number (LUID) Windows gave the card
//   performance counters "GPU Adapter Memory"                   memory in use by all programs, per LUID. Asked for by their
//                                                               English names (PdhAddEnglishCounter), which works in every language
//   D3DKMTQueryAdapterInfo KMTQAITYPE_ADAPTERTYPE (15)          software, indirect and virtual adapters
//   D3DKMTQueryAdapterInfo KMTQAITYPE_ADAPTERPERFDATA (62)      temperature in tenths of a degree, as Task Manager shows it
//   D3D12 D3D12_FEATURE_ARCHITECTURE                            UMA: the card shares the computer's ordinary memory
// Started with --plain it leaves out the last three, in case one of them does not work on some PC.
//
// Written for the C# 5 compiler that comes with Windows (.NET Framework 4).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class AtlasCard
{
    // ---------- DXGI and D3D12, called through their method tables so that no interface has to be described in full

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Desc1
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description;
        public uint VendorId, DeviceId, SubSysId, Revision;
        public UIntPtr DedicatedVideoMemory, DedicatedSystemMemory, SharedSystemMemory;
        public uint LuidLow; public int LuidHigh;
        public uint Flags;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Architecture { public uint NodeIndex; public int TileBasedRenderer; public int UMA; public int CacheCoherentUMA; }

    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int EnumAdapters1Fn(IntPtr self, uint index, out IntPtr adapter);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetDesc1Fn(IntPtr self, out Desc1 desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int CheckFeatureSupportFn(IntPtr self, int feature, ref Architecture data, uint size);

    [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr factory);
    [DllImport("d3d12.dll")] static extern int D3D12CreateDevice(IntPtr adapter, int minimumLevel, ref Guid riid, out IntPtr device);

    const int FACTORY1_ENUM_ADAPTERS1 = 12;       // IUnknown 3, IDXGIObject 4, IDXGIFactory 5
    const int ADAPTER1_GET_DESC1 = 10;            // IUnknown 3, IDXGIObject 4, IDXGIAdapter 3
    const int DEVICE_CHECK_FEATURE_SUPPORT = 13;  // IUnknown 3, ID3D12Object 4, ID3D12Device 6
    const int DXGI_ERROR_NOT_FOUND = unchecked((int)0x887A0002);

    static Delegate Method(IntPtr obj, int slot, Type t)
    {
        IntPtr table = Marshal.ReadIntPtr(obj);
        return Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table, slot * IntPtr.Size), t);
    }

    // ---------- D3DKMT (gdi32)

    [StructLayout(LayoutKind.Sequential)] struct OpenFromLuid { public uint LuidLow; public int LuidHigh; public uint Adapter; }
    [StructLayout(LayoutKind.Sequential)] struct QueryInfo { public uint Adapter; public int Type; public IntPtr Data; public uint Size; }
    [StructLayout(LayoutKind.Sequential)] struct CloseAdapter { public uint Adapter; }
    [DllImport("gdi32.dll")] static extern int D3DKMTOpenAdapterFromLuid(ref OpenFromLuid a);
    [DllImport("gdi32.dll")] static extern int D3DKMTQueryAdapterInfo(ref QueryInfo q);
    [DllImport("gdi32.dll")] static extern int D3DKMTCloseAdapter(ref CloseAdapter c);
    const int KMTQAITYPE_ADAPTERTYPE = 15, KMTQAITYPE_ADAPTERPERFDATA = 62;
    const int PERFDATA_SIZE = 64, PERFDATA_TEMPERATURE = 56;   // D3DKMT_ADAPTER_PERFDATA: UINT32, 5 x ULONGLONG, 3 x ULONG, UCHAR

    /** Asks Windows one thing about a card. Null when it does not say. */
    static byte[] Query(uint low, int high, int type, int size)
    {
        OpenFromLuid o = new OpenFromLuid(); o.LuidLow = low; o.LuidHigh = high;
        if (D3DKMTOpenAdapterFromLuid(ref o) != 0) return null;
        IntPtr p = Marshal.AllocHGlobal(size);
        try
        {
            for (int i = 0; i < size; i++) Marshal.WriteByte(p, i, 0);
            QueryInfo q = new QueryInfo(); q.Adapter = o.Adapter; q.Type = type; q.Data = p; q.Size = (uint)size;
            if (D3DKMTQueryAdapterInfo(ref q) != 0) return null;
            byte[] b = new byte[size];
            Marshal.Copy(p, b, 0, size);
            return b;
        }
        finally
        {
            Marshal.FreeHGlobal(p);
            CloseAdapter c = new CloseAdapter(); c.Adapter = o.Adapter;
            D3DKMTCloseAdapter(ref c);
        }
    }

    // ---------- performance counters (pdh)

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern int PdhOpenQueryW(string source, IntPtr user, out IntPtr query);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern int PdhAddEnglishCounterW(IntPtr query, string path, IntPtr user, out IntPtr counter);
    [DllImport("pdh.dll")] static extern int PdhCollectQueryData(IntPtr query);
    [DllImport("pdh.dll")] static extern int PdhGetFormattedCounterArrayW(IntPtr counter, uint format, ref uint size, out uint count, IntPtr buffer);
    [DllImport("pdh.dll")] static extern int PdhCloseQuery(IntPtr query);
    const int PDH_MORE_DATA = unchecked((int)0x800007D2);
    const uint PDH_FMT_LARGE = 0x400;
    const int ITEM_SIZE = 24, ITEM_STATUS = 8, ITEM_VALUE = 16;   // PDH_FMT_COUNTERVALUE_ITEM_W, the same with 32 and 64 bits

    static IntPtr query = IntPtr.Zero, dedicated = IntPtr.Zero, shared = IntPtr.Zero;

    static void OpenCounters()
    {
        if (query != IntPtr.Zero) return;
        IntPtr q;
        int r = PdhOpenQueryW(null, IntPtr.Zero, out q);
        if (r != 0) throw new Exception("counters " + r.ToString("x8"));
        IntPtr d, s;
        r = PdhAddEnglishCounterW(q, "\\GPU Adapter Memory(*)\\Dedicated Usage", IntPtr.Zero, out d);
        if (r != 0) { PdhCloseQuery(q); throw new Exception("counter " + r.ToString("x8")); }
        if (PdhAddEnglishCounterW(q, "\\GPU Adapter Memory(*)\\Shared Usage", IntPtr.Zero, out s) != 0) s = IntPtr.Zero;
        query = q; dedicated = d; shared = s;
    }
    static void CloseCounters()
    {
        if (query != IntPtr.Zero) PdhCloseQuery(query);
        query = IntPtr.Zero; dedicated = IntPtr.Zero; shared = IntPtr.Zero;
    }

    static void Values(IntPtr counter, string what, TextWriter o, bool must)
    {
        if (counter == IntPtr.Zero) return;
        uint size = 0, count = 0;
        int r = PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, ref size, out count, IntPtr.Zero);
        if (r != PDH_MORE_DATA || size == 0) { if (must) throw new Exception("values " + r.ToString("x8")); return; }
        size += 1024;        // a little room, should a program start drawing between the two calls
        IntPtr p = Marshal.AllocHGlobal((int)size);
        try
        {
            r = PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, ref size, out count, p);
            if (r != 0) { if (must) throw new Exception("values " + r.ToString("x8")); return; }
            for (int i = 0; i < (int)count; i++)
            {
                IntPtr item = new IntPtr(p.ToInt64() + (long)i * ITEM_SIZE);
                uint status = (uint)Marshal.ReadInt32(item, ITEM_STATUS);
                if (status != 0 && status != 1) continue;      // PDH_CSTATUS_VALID_DATA, PDH_CSTATUS_NEW_DATA
                string name = Marshal.PtrToStringUni(Marshal.ReadIntPtr(item));
                o.WriteLine(what + "\t" + Clean(name) + "\t" + Marshal.ReadInt64(item, ITEM_VALUE).ToString(CultureInfo.InvariantCulture));
            }
        }
        finally { Marshal.FreeHGlobal(p); }
    }

    // ---------- the two questions

    static bool plain = false;
    static Dictionary<string, string> shares = new Dictionary<string, string>();

    static string Clean(string s)
    {
        StringBuilder b = new StringBuilder();
        foreach (char c in s ?? "") b.Append(c < ' ' ? ' ' : c);
        return b.ToString().Trim();
    }

    /** Whether the card uses the computer's ordinary memory: "1", "0", or "-" when Windows does not say. Asked once per card. */
    static string Shares(IntPtr adapter, string luid)
    {
        string known;
        if (shares.TryGetValue(luid, out known)) return known;
        string answer = "-";
        try
        {
            Guid id = new Guid("189819f1-1db6-4b57-be54-1821339b85f7");   // ID3D12Device
            IntPtr device;
            if (D3D12CreateDevice(adapter, 0xb000, ref id, out device) == 0 && device != IntPtr.Zero)
            {
                try
                {
                    Architecture a = new Architecture();
                    CheckFeatureSupportFn check = (CheckFeatureSupportFn)Method(device, DEVICE_CHECK_FEATURE_SUPPORT, typeof(CheckFeatureSupportFn));
                    if (check(device, 1, ref a, 16) == 0) answer = a.UMA != 0 ? "1" : "0";
                }
                finally { Marshal.Release(device); }
            }
        }
        catch (Exception) { }
        shares[luid] = answer;
        return answer;
    }

    static void Find(TextWriter o)
    {
        Guid id = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");       // IDXGIFactory1
        IntPtr factory;
        int r = CreateDXGIFactory1(ref id, out factory);
        if (r != 0 || factory == IntPtr.Zero) throw new Exception("dxgi " + r.ToString("x8"));
        try
        {
            EnumAdapters1Fn next = (EnumAdapters1Fn)Method(factory, FACTORY1_ENUM_ADAPTERS1, typeof(EnumAdapters1Fn));
            for (uint i = 0; i < 64; i++)
            {
                IntPtr adapter;
                r = next(factory, i, out adapter);
                if (r == DXGI_ERROR_NOT_FOUND) break;
                if (r != 0 || adapter == IntPtr.Zero) throw new Exception("adapter " + r.ToString("x8"));
                try
                {
                    Desc1 d;
                    GetDesc1Fn describe = (GetDesc1Fn)Method(adapter, ADAPTER1_GET_DESC1, typeof(GetDesc1Fn));
                    if (describe(adapter, out d) != 0) continue;
                    string luid = d.LuidHigh.ToString("x8") + "_" + d.LuidLow.ToString("x8");
                    string type = "-", uma = "-";
                    bool software = (d.Flags & 3) != 0 || d.VendorId == 0x1414;      // remote, software, Microsoft's own stand-ins
                    if (!plain)
                    {
                        try { byte[] t = Query(d.LuidLow, d.LuidHigh, KMTQAITYPE_ADAPTERTYPE, 4); if (t != null) type = BitConverter.ToUInt32(t, 0).ToString(CultureInfo.InvariantCulture); } catch (Exception) { }
                        if (!software) uma = Shares(adapter, luid);
                    }
                    o.WriteLine(string.Join("\t", new string[] { "card", luid, d.VendorId.ToString("x4"), d.DeviceId.ToString("x4"),
                        d.Flags.ToString(CultureInfo.InvariantCulture), d.DedicatedVideoMemory.ToUInt64().ToString(CultureInfo.InvariantCulture),
                        d.DedicatedSystemMemory.ToUInt64().ToString(CultureInfo.InvariantCulture), d.SharedSystemMemory.ToUInt64().ToString(CultureInfo.InvariantCulture),
                        type, uma, Clean(d.Description) }));
                }
                finally { Marshal.Release(adapter); }
            }
        }
        finally { Marshal.Release(factory); }
    }

    static void Read(string[] words, TextWriter o)
    {
        try
        {
            OpenCounters();
            int r = PdhCollectQueryData(query);
            if (r != 0) throw new Exception("collect " + r.ToString("x8"));
        }
        catch (Exception)
        {
            // Opened once more: after the graphics driver was replaced, the old question no longer gets answers.
            CloseCounters();
            OpenCounters();
            int r = PdhCollectQueryData(query);
            if (r != 0) { CloseCounters(); throw new Exception("collect " + r.ToString("x8")); }
        }
        Values(dedicated, "dedicated", o, true);
        Values(shared, "shared", o, false);
        if (plain || words.Length < 3 || words[2] != "temp") return;
        try
        {
            string[] parts = words[1].Split('_');
            int high = int.Parse(parts[0], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            uint low = uint.Parse(parts[1], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            byte[] b = Query(low, high, KMTQAITYPE_ADAPTERPERFDATA, PERFDATA_SIZE);
            if (b != null) o.WriteLine("temp\t" + BitConverter.ToUInt32(b, PERFDATA_TEMPERATURE).ToString(CultureInfo.InvariantCulture));
        }
        catch (Exception) { }
    }

    static int Main(string[] args)
    {
        plain = args.Length > 0 && args[0] == "--plain";
        StreamWriter o = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        TextReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        string line;
        while ((line = input.ReadLine()) != null)
        {
            string[] words = line.Trim().Split(' ');
            // Answers are gathered first, so a failure half way never leaves half an answer.
            StringWriter answer = new StringWriter();
            answer.NewLine = "\n";
            try
            {
                if (words[0] == "find") Find(answer);
                else if (words[0] == "read" && words.Length >= 2) Read(words, answer);
                else throw new Exception("unknown");
                o.Write(answer.ToString());
            }
            catch (Exception e) { o.Write("error\t" + Clean(e.GetType().Name + " " + e.Message) + "\n"); }
            o.Write("end\n");
            o.Flush();
        }
        return 0;
    }
}
