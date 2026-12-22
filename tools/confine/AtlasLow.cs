// Atlas careful commands on Windows: a small launcher that starts one command at LOW integrity level.
//
// Atlas compiles this file once with the C# compiler that ships with Windows and keeps the result in its
// data folder (confine/atlas-low.exe). Nothing here is downloaded.
//
// Two uses:
//   atlas-low.exe                 Starts the program named in ATLAS_LOW_APP with the command line in
//                                 ATLAS_LOW_LINE, at low integrity, with this launcher's standard input,
//                                 output and error, inside a job that ends every program in it when this
//                                 launcher ends. Waits, then exits with the program's exit code. Both
//                                 variables are removed before the program starts. The command line is
//                                 handed over exactly as built by Atlas: nothing here rebuilds or reads it.
//   atlas-low.exe --protect DIR   Marks DIR (and what it holds, now and later) so that programs at low
//                                 integrity can neither read nor change it.
//   atlas-low.exe --open DIR      Marks DIR (and what it holds, now and later) so that programs at low
//                                 integrity can change it.
//   atlas-low.exe --close DIR     Removes the mark again, so DIR is back to the ordinary level.
//   None of these needs administrator rights for a folder the user owns.
//
// If anything goes wrong before the program has started, the program is NOT started some other way: the
// launcher says so on its error output and exits with code 125.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

static class AtlasLow
{
    const int FAILED = 125;

    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 2 && args[0] == "--protect") { Mark(args[1], "S:(ML;OICI;NRNW;;;ME)"); return 0; }
            if (args.Length == 2 && args[0] == "--open") { Mark(args[1], "S:(ML;OICI;NW;;;LW)"); return 0; }
            if (args.Length == 2 && args[0] == "--close") { Mark(args[1], null); return 0; }
            if (args.Length != 0) { Console.Error.WriteLine("Atlas careful launcher: unexpected arguments."); return FAILED; }
            string app = Environment.GetEnvironmentVariable("ATLAS_LOW_APP");
            string line = Environment.GetEnvironmentVariable("ATLAS_LOW_LINE");
            Environment.SetEnvironmentVariable("ATLAS_LOW_APP", null);
            Environment.SetEnvironmentVariable("ATLAS_LOW_LINE", null);
            if (String.IsNullOrEmpty(app) || String.IsNullOrEmpty(line)) { Console.Error.WriteLine("Atlas careful launcher: nothing to start."); return FAILED; }
            return Run(app, line);
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("The command was not run, because Atlas could not start it with reduced rights: " + e.Message);
            return FAILED;
        }
    }

    // ---------- starting the program at low integrity

    static int Run(string app, string line)
    {
        IntPtr self = IntPtr.Zero, low = IntPtr.Zero, sid = IntPtr.Zero, job = IntPtr.Zero;
        PROCESS_INFORMATION pi = new PROCESS_INFORMATION();
        try
        {
            if (!OpenProcessToken(GetCurrentProcess(), TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ASSIGN_PRIMARY | TOKEN_ADJUST_DEFAULT, out self)) throw Win("reading this program's rights");
            if (!DuplicateTokenEx(self, TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ASSIGN_PRIMARY | TOKEN_ADJUST_DEFAULT, IntPtr.Zero, 2 /* impersonation */, 1 /* primary */, out low)) throw Win("copying this program's rights");
            if (!ConvertStringSidToSid("S-1-16-4096", out sid)) throw Win("naming the low level");
            TOKEN_MANDATORY_LABEL tml = new TOKEN_MANDATORY_LABEL();
            tml.Sid = sid; tml.Attributes = SE_GROUP_INTEGRITY;
            int size = Marshal.SizeOf(typeof(TOKEN_MANDATORY_LABEL)) + GetLengthSid(sid);
            if (!SetTokenInformation(low, 25 /* TokenIntegrityLevel */, ref tml, size)) throw Win("lowering the rights");

            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw Win("making a job");
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if (!SetInformationJobObject(job, 9 /* extended limits */, ref lim, Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)))) throw Win("setting up the job");
            // No clipboard, no window handles from outside the job, no shared atoms, no desktop switching,
            // no changes to system or display settings, and no signing out or shutting down.
            uint ui = UILIMIT_HANDLES | UILIMIT_READCLIPBOARD | UILIMIT_WRITECLIPBOARD | UILIMIT_SYSTEMPARAMETERS | UILIMIT_DISPLAYSETTINGS | UILIMIT_GLOBALATOMS | UILIMIT_DESKTOP | UILIMIT_EXITWINDOWS;
            if (!SetInformationJobObjectUi(job, 4 /* basic UI restrictions */, ref ui, 4)) throw Win("limiting the job");

            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            si.dwFlags = STARTF_USESTDHANDLES;
            si.hStdInput = Std(-10); si.hStdOutput = Std(-11); si.hStdError = Std(-12);

            StringBuilder cmd = new StringBuilder(line, line.Length + 1);
            // Suspended until it is inside the job, so nothing it starts can escape the job.
            if (!CreateProcessAsUser(low, app, cmd, IntPtr.Zero, IntPtr.Zero, true, CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT, IntPtr.Zero, null, ref si, out pi)) throw Win("starting the command");
            if (!AssignProcessToJobObject(job, pi.hProcess)) { TerminateProcess(pi.hProcess, FAILED); throw Win("putting the command in its job"); }
            if (ResumeThread(pi.hThread) == 0xFFFFFFFF) { TerminateProcess(pi.hProcess, FAILED); throw Win("letting the command run"); }

            WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
            uint code;
            if (!GetExitCodeProcess(pi.hProcess, out code)) code = 1;
            return unchecked((int)code);
        }
        finally
        {
            if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            if (sid != IntPtr.Zero) LocalFree(sid);
            if (low != IntPtr.Zero) CloseHandle(low);
            if (self != IntPtr.Zero) CloseHandle(self);
            // Closing the job ends anything the command left running.
            if (job != IntPtr.Zero) CloseHandle(job);
        }
    }

    static IntPtr Std(int which)
    {
        IntPtr h = GetStdHandle(which);
        if (h != IntPtr.Zero && h != new IntPtr(-1)) SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
        return h;
    }

    // ---------- keeping low programs out of a folder

    // Sets the integrity mark of one folder. The mark is passed on by Windows itself to everything inside that
    // takes its marks from its folder. With no mark given, the folder's own mark is removed, which puts it and
    // what is inside back to the ordinary level.
    static void Mark(string dir, string sddl)
    {
        IntPtr sd = IntPtr.Zero, sacl = IntPtr.Zero;
        try
        {
            if (sddl != null)
            {
                uint sdSize;
                if (!ConvertStringSecurityDescriptorToSecurityDescriptor(sddl, 1, out sd, out sdSize)) throw Win("building the mark");
                bool present, defaulted;
                if (!GetSecurityDescriptorSacl(sd, out present, out sacl, out defaulted) || !present) throw Win("reading the mark");
            }
            else
            {
                // An empty list: no mark at all.
                sacl = Marshal.AllocHGlobal(64);
                if (!InitializeAcl(sacl, 64, 2)) throw Win("building an empty mark");
            }
            uint r = SetNamedSecurityInfo(dir, 1 /* file */, LABEL_SECURITY_INFORMATION, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, sacl);
            if (r != 0) throw new Exception("marking the folder: " + new Win32Exception((int)r).Message + " (" + r + ")");
        }
        finally
        {
            if (sd != IntPtr.Zero) LocalFree(sd);
            else if (sacl != IntPtr.Zero) Marshal.FreeHGlobal(sacl);
        }
    }

    static Exception Win(string what) { int e = Marshal.GetLastWin32Error(); return new Exception(what + ": " + new Win32Exception(e).Message + " (" + e + ")"); }

    // ---------- Windows functions

    const uint TOKEN_DUPLICATE = 0x0002, TOKEN_ASSIGN_PRIMARY = 0x0001, TOKEN_QUERY = 0x0008, TOKEN_ADJUST_DEFAULT = 0x0080;
    const uint SE_GROUP_INTEGRITY = 0x20;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
    const uint UILIMIT_HANDLES = 0x1, UILIMIT_READCLIPBOARD = 0x2, UILIMIT_WRITECLIPBOARD = 0x4, UILIMIT_SYSTEMPARAMETERS = 0x8,
        UILIMIT_DISPLAYSETTINGS = 0x10, UILIMIT_GLOBALATOMS = 0x20, UILIMIT_DESKTOP = 0x40, UILIMIT_EXITWINDOWS = 0x80;
    const int STARTF_USESTDHANDLES = 0x100;
    const uint CREATE_SUSPENDED = 0x4, CREATE_UNICODE_ENVIRONMENT = 0x400;
    const uint HANDLE_FLAG_INHERIT = 1;
    const uint LABEL_SECURITY_INFORMATION = 0x10;

    [StructLayout(LayoutKind.Sequential)] struct TOKEN_MANDATORY_LABEL { public IntPtr Sid; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS { public ulong a, b, c, d, e, f; }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int cls, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int size);
    [DllImport("kernel32.dll", SetLastError = true, EntryPoint = "SetInformationJobObject")] static extern bool SetInformationJobObjectUi(IntPtr job, int cls, ref uint info, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, int code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr token, uint access, IntPtr attrs, int level, int type, out IntPtr result);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSid(string sid, out IntPtr result);
    [DllImport("advapi32.dll")] static extern int GetLengthSid(IntPtr sid);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int cls, ref TOKEN_MANDATORY_LABEL info, int size);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessAsUser(IntPtr token, string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string sddl, int revision, out IntPtr sd, out uint size);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetSecurityDescriptorSacl(IntPtr sd, out bool present, out IntPtr sacl, out bool defaulted);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool InitializeAcl(IntPtr acl, int size, int revision);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
    static extern uint SetNamedSecurityInfo(string name, int type, uint info, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
}
