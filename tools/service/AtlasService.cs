// The small Windows service program for Atlas AI Command.
//
// Node.js cannot be a Windows service by itself, so this program is the service. It starts the Atlas
// core (node.exe running src/core/main.ts), asks it to stop gently when the service is stopped, starts
// it again if it stops by itself (waiting longer each time, at most 5 times an hour), and writes a plain
// log to logs\service.log in the data folder.
//
// It is compiled on the PC by tools/service.ts with the C# compiler that is part of Windows
// (%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe), so nothing is downloaded. That compiler only
// understands C# 5, so this file uses nothing newer.
//
// Its settings are in AtlasService.conf, next to the program, written by tools/service.ts.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace AtlasAICommand
{
    public class AtlasService : ServiceBase
    {
        const string Name = "AtlasAICommand";
        const int MaxRestartsPerHour = 5;
        const int StopWaitSeconds = 30;

        readonly object logGate = new object();
        readonly ManualResetEvent stopRequested = new ManualResetEvent(false);
        readonly List<DateTime> restarts = new List<DateTime>();
        Dictionary<string, string> conf;
        string logFile;
        volatile Process child;
        volatile bool stopping;
        Thread watcher;
        IntPtr job = IntPtr.Zero;

        public AtlasService()
        {
            ServiceName = Name;
            CanStop = true;
            CanShutdown = true;
            AutoLog = true;
        }

        public static int Main(string[] args)
        {
            // Used by tools/service.ts to prove the program was built and can read its settings.
            if (args.Length > 0 && args[0] == "--check")
            {
                try
                {
                    Dictionary<string, string> c = ReadConf();
                    foreach (string key in new string[] { "node", "script", "program", "data", "account" })
                        if (!c.ContainsKey(key) || c[key].Length == 0) { Console.WriteLine("The setting " + key + " is missing."); return 2; }
                    Console.WriteLine("ok");
                    return 0;
                }
                catch (Exception e) { Console.WriteLine("The settings could not be read: " + e.Message); return 1; }
            }
            ServiceBase.Run(new AtlasService());
            return 0;
        }

        static string Here { get { return AppDomain.CurrentDomain.BaseDirectory; } }

        static Dictionary<string, string> ReadConf()
        {
            Dictionary<string, string> d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (string raw in File.ReadAllLines(Path.Combine(Here, "AtlasService.conf"), Encoding.UTF8))
            {
                string line = raw.Trim();
                if (line.Length == 0 || line.StartsWith("#")) continue;
                int eq = line.IndexOf('=');
                if (eq <= 0) continue;
                d[line.Substring(0, eq).Trim()] = line.Substring(eq + 1).Trim();
            }
            return d;
        }

        string Setting(string key) { string v; return conf.TryGetValue(key, out v) ? v : ""; }

        void Log(string message)
        {
            if (logFile == null) return;
            lock (logGate)
            {
                try
                {
                    FileInfo f = new FileInfo(logFile);
                    if (f.Exists && f.Length > 5 * 1024 * 1024)
                    {
                        string old = Path.Combine(Path.GetDirectoryName(logFile), "service.old.log");
                        if (File.Exists(old)) File.Delete(old);
                        File.Move(logFile, old);
                    }
                    File.AppendAllText(logFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + message + Environment.NewLine, Encoding.UTF8);
                }
                catch { /* a log that cannot be written must never stop the service */ }
            }
        }

        protected override void OnStart(string[] args)
        {
            conf = ReadConf();
            string logs = Path.Combine(Setting("data"), "logs");
            Directory.CreateDirectory(logs);
            logFile = Path.Combine(logs, "service.log");
            Log("The Atlas service is starting.");
            job = MakeJob();
            watcher = new Thread(Watch);
            watcher.IsBackground = true;
            watcher.Start();
        }

        // Starts Atlas, waits for it to end, and starts it again if it ended by itself.
        void Watch()
        {
            int failures = 0;
            while (!stopping)
            {
                DateTime began = DateTime.UtcNow;
                Process p = null;
                try { p = StartChild(); }
                catch (Exception e) { Log("Atlas could not be started: " + e.Message); }
                if (p != null)
                {
                    p.WaitForExit();
                    if (stopping) break;
                    Log("Atlas stopped by itself (exit code " + p.ExitCode + ").");
                }
                if (stopping) break;

                // A run of more than ten minutes counts as working: the waiting starts small again.
                if (DateTime.UtcNow - began > TimeSpan.FromMinutes(10)) failures = 0;
                DateTime now = DateTime.UtcNow;
                restarts.RemoveAll(delegate(DateTime t) { return now - t > TimeSpan.FromHours(1); });
                if (restarts.Count >= MaxRestartsPerHour)
                {
                    Log("Atlas stopped " + MaxRestartsPerHour + " times within an hour, so the service has stopped trying. Read the lines above, then start the service again.");
                    ExitCode = 1067;
                    ThreadPool.QueueUserWorkItem(delegate { try { Stop(); } catch { } });
                    return;
                }
                int wait = Math.Min(300, 5 << Math.Min(failures, 6));
                failures++;
                Log("Starting Atlas again in " + wait + " seconds.");
                if (stopRequested.WaitOne(TimeSpan.FromSeconds(wait))) break;
                restarts.Add(DateTime.UtcNow);
            }
        }

        static string Quote(string a)
        {
            if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return a;
            StringBuilder sb = new StringBuilder("\"");
            int slashes = 0;
            foreach (char ch in a)
            {
                if (ch == '\\') { slashes++; continue; }
                if (ch == '"') { sb.Append('\\', slashes * 2 + 1).Append('"'); slashes = 0; continue; }
                sb.Append('\\', slashes).Append(ch); slashes = 0;
            }
            return sb.Append('\\', slashes * 2).Append('"').ToString();
        }

        Process StartChild()
        {
            ProcessStartInfo psi = new ProcessStartInfo(Setting("node"), Quote(Setting("script")));
            psi.WorkingDirectory = Setting("program");
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardInput = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.EnvironmentVariables["ATLAS_DATA_DIR"] = Setting("data");
            psi.EnvironmentVariables["ATLAS_SERVICE"] = "1";
            psi.EnvironmentVariables["ATLAS_SERVICE_ACCOUNT"] = Setting("account");
            psi.EnvironmentVariables["ATLAS_OWNER_ACCOUNTS"] = Setting("owners");
            psi.EnvironmentVariables["ATLAS_STOP_ON_STDIN"] = "1";
            psi.EnvironmentVariables["NODE_NO_WARNINGS"] = "1";
            if (Setting("runAsNode") == "1") psi.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";

            Process p = new Process();
            p.StartInfo = psi;
            // The core keeps its own detailed log; here only its start line and its error messages are kept.
            p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null && e.Data.StartsWith("ATLAS_")) Log("Atlas says: " + e.Data); };
            p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null && e.Data.Trim().Length > 0) Log("Atlas reports: " + e.Data); };
            p.Start();
            // Everything Atlas starts belongs to this service: if the service ends, so do they.
            if (job != IntPtr.Zero) AssignProcessToJobObject(job, p.Handle);
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            child = p;
            Log("Atlas started (process " + p.Id + ").");
            return p;
        }

        protected override void OnStop() { StopChild(); }
        protected override void OnShutdown() { StopChild(); }

        void StopChild()
        {
            stopping = true;
            stopRequested.Set();
            try { RequestAdditionalTime((StopWaitSeconds + 5) * 1000); } catch { }
            Process p = child;
            if (p != null)
            {
                try
                {
                    if (!p.HasExited)
                    {
                        Log("Asking Atlas to stop.");
                        try { p.StandardInput.Close(); } catch { }
                        if (!p.WaitForExit(StopWaitSeconds * 1000))
                        {
                            Log("Atlas did not stop within " + StopWaitSeconds + " seconds, so it was ended.");
                            try { p.Kill(); } catch { }
                        }
                    }
                }
                catch (Exception e) { Log("While stopping: " + e.Message); }
            }
            if (job != IntPtr.Zero) { CloseHandle(job); job = IntPtr.Zero; }   // ends anything Atlas left behind
            Log("The Atlas service has stopped.");
        }

        // ---------- a Windows "job": every program Atlas starts ends when the service ends

        [StructLayout(LayoutKind.Sequential)]
        struct BasicLimits
        {
            public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct IoCounters { public ulong a, b, c, d, e, f; }
        [StructLayout(LayoutKind.Sequential)]
        struct ExtendedLimits
        {
            public BasicLimits Basic;
            public IoCounters Io;
            public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
        }
        const int ExtendedLimitInformation = 9;
        const uint KillOnJobClose = 0x2000;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits info, uint size);
        [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

        IntPtr MakeJob()
        {
            try
            {
                IntPtr j = CreateJobObject(IntPtr.Zero, null);
                if (j == IntPtr.Zero) return IntPtr.Zero;
                ExtendedLimits info = new ExtendedLimits();
                info.Basic.LimitFlags = KillOnJobClose;
                if (!SetInformationJobObject(j, ExtendedLimitInformation, ref info, (uint)Marshal.SizeOf(typeof(ExtendedLimits)))) { CloseHandle(j); return IntPtr.Zero; }
                return j;
            }
            catch (Exception e) { Log("Could not group the programs Atlas starts: " + e.Message); return IntPtr.Zero; }
        }
    }
}
