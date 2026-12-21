// ServiceOPD2Hr.exe — ตัวเปิดโปรแกรม (ไม่มีหน้าต่าง command prompt)
//   - เปิดเซิร์ฟเวอร์ Node.js แบบซ่อนหน้าต่าง (พอร์ต 3506) และเก็บ log ไว้ที่ C:\ProgramData\ServiceOPD2Hr\logs
//   - เปิดหน้าโปรแกรมเป็นหน้าต่างแอป (Microsoft Edge / Chrome โหมด --app) ไม่มีแถบที่อยู่เว็บ
//   - มีไอคอนที่ถาดระบบ (ข้างนาฬิกา): เปิดโปรแกรม / ปิดโปรแกรม
//   - เซิร์ฟเวอร์หยุดเองโดยไม่ได้ตั้งใจ -> เปิดใหม่อัตโนมัติ
// คอมไพล์ด้วย csc.exe ของ .NET Framework 4 (มีอยู่ใน Windows) — ใช้ไวยากรณ์ C# 5
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Program
{
    const int PORT = 3506;
    const string URL = "http://localhost:3506/";
    static readonly string BaseDir = AppDomain.CurrentDomain.BaseDirectory;
    static string DataDir;
    static string LogFile;
    static readonly object LogLock = new object();
    static Process server;
    static volatile bool quitting;
    static int restarts;
    static NotifyIcon tray;
    static Control ui;

    [STAThread]
    static void Main()
    {
        bool created;
        Mutex mutex = new Mutex(true, "Local\\ServiceOPD2Hr_Launcher", out created);
        if (!created)
        {
            // เปิดอยู่แล้ว -> แค่เปิดหน้าต่างโปรแกรม
            if (WaitReady(20000)) OpenApp();
            return;
        }

        DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "ServiceOPD2Hr");
        try { Directory.CreateDirectory(Path.Combine(DataDir, "logs")); } catch { }
        LogFile = Path.Combine(DataDir, "logs", "server.log");

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        ui = new Control();
        ui.CreateControl();

        tray = new NotifyIcon();
        try { tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { tray.Icon = SystemIcons.Application; }
        tray.Text = "Service OPD 2Hr. (พอร์ต " + PORT + ")";
        ContextMenuStrip menu = new ContextMenuStrip();
        ToolStripItem open = menu.Items.Add("เปิดโปรแกรม", null, delegate { OpenApp(); });
        open.Font = new Font(open.Font, FontStyle.Bold);
        menu.Items.Add("เปิดในเว็บเบราว์เซอร์", null, delegate { OpenBrowser(); });
        menu.Items.Add("โฟลเดอร์ข้อมูล / log", null, delegate { Process.Start("explorer.exe", "\"" + DataDir + "\""); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("ปิดโปรแกรม (หยุดเซิร์ฟเวอร์)", null, delegate { Quit(); });
        tray.ContextMenuStrip = menu;
        tray.DoubleClick += delegate { OpenApp(); };
        tray.Visible = true;

        Application.ApplicationExit += delegate { StopServer(); };
        AppDomain.CurrentDomain.ProcessExit += delegate { StopServer(); };

        if (!PortOpen()) StartServer();
        ThreadPool.QueueUserWorkItem(delegate
        {
            if (WaitReady(45000)) OpenApp();
            else Balloon("เปิดเซิร์ฟเวอร์ไม่สำเร็จ ดูรายละเอียดที่ " + LogFile, ToolTipIcon.Error);
        });

        Application.Run();
        GC.KeepAlive(mutex);
    }

    // ---------- เซิร์ฟเวอร์ ----------
    static string FindNode()
    {
        // 1) Node.js ที่ติดตั้งมากับโปรแกรม  2) Node.js ที่มีอยู่แล้วในเครื่อง (ตัวติดตั้งข้ามการติดตั้งซ้ำ)
        string bundled = Path.Combine(BaseDir, "runtime", "opd2hr-node.exe");
        if (File.Exists(bundled)) return bundled;
        string hint = Path.Combine(BaseDir, "node-path.txt");
        try
        {
            if (File.Exists(hint))
            {
                string p = File.ReadAllText(hint).Trim();
                if (p.Length > 0 && File.Exists(p)) return p;
            }
        }
        catch { }
        string pathVar = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in pathVar.Split(';'))
        {
            try
            {
                string p = Path.Combine(dir.Trim().Trim('"'), "node.exe");
                if (dir.Trim().Length > 0 && File.Exists(p)) return p;
            }
            catch { }
        }
        string pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs\\node.exe");
        if (File.Exists(pf)) return pf;
        return null;
    }

    static void StartServer()
    {
        if (quitting) return;
        string node = FindNode();
        if (node == null)
        {
            Log("ไม่พบ Node.js");
            MessageBox.Show("ไม่พบ Node.js สำหรับเปิดเซิร์ฟเวอร์\nกรุณาติดตั้งโปรแกรม Service OPD 2Hr. ใหม่", "Service OPD 2Hr.", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        string appDir = Path.Combine(BaseDir, "app");
        ProcessStartInfo psi = new ProcessStartInfo(node, "\"" + Path.Combine(appDir, "server.js") + "\"");
        psi.WorkingDirectory = appDir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.WindowStyle = ProcessWindowStyle.Hidden;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;
        psi.EnvironmentVariables["SERVICE_OPD_DATA"] = DataDir;
        psi.EnvironmentVariables["NODE_ENV"] = "production";

        Process p = new Process();
        p.StartInfo = psi;
        p.EnableRaisingEvents = true;
        p.OutputDataReceived += delegate (object s, DataReceivedEventArgs e) { if (e.Data != null) Log(e.Data); };
        p.ErrorDataReceived += delegate (object s, DataReceivedEventArgs e) { if (e.Data != null) Log("[err] " + e.Data); };
        p.Exited += delegate
        {
            if (quitting) return;
            Log("เซิร์ฟเวอร์หยุดทำงาน (exit " + SafeExitCode(p) + ")");
            if (restarts++ < 100)
            {
                Thread.Sleep(3000);
                if (!quitting && !PortOpen()) StartServer();
            }
        };
        try
        {
            Log("เริ่มเซิร์ฟเวอร์: " + node);
            p.Start();
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            server = p;
        }
        catch (Exception ex)
        {
            Log("เปิดเซิร์ฟเวอร์ไม่ได้: " + ex.Message);
        }
    }

    static string SafeExitCode(Process p)
    {
        try { return p.ExitCode.ToString(); } catch { return "?"; }
    }

    static void StopServer()
    {
        quitting = true;
        try { if (server != null && !server.HasExited) server.Kill(); } catch { }
    }

    static void Quit()
    {
        StopServer();
        if (tray != null) tray.Visible = false;
        Application.Exit();
    }

    static bool PortOpen()
    {
        try
        {
            using (TcpClient c = new TcpClient())
            {
                IAsyncResult r = c.BeginConnect("127.0.0.1", PORT, null, null);
                bool ok = r.AsyncWaitHandle.WaitOne(500) && c.Connected;
                if (ok) c.EndConnect(r);
                return ok;
            }
        }
        catch { return false; }
    }

    static bool WaitReady(int ms)
    {
        DateTime end = DateTime.Now.AddMilliseconds(ms);
        while (DateTime.Now < end)
        {
            if (PortOpen()) return true;
            Thread.Sleep(400);
        }
        return false;
    }

    // ---------- หน้าต่างโปรแกรม ----------
    static string FindExe(string[] rel)
    {
        string[] roots = {
            Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
            Environment.GetEnvironmentVariable("ProgramFiles"),
            Environment.GetEnvironmentVariable("LOCALAPPDATA")
        };
        foreach (string r in roots)
        {
            if (string.IsNullOrEmpty(r)) continue;
            foreach (string x in rel)
            {
                string p = Path.Combine(r, x);
                if (File.Exists(p)) return p;
            }
        }
        return null;
    }

    static void OpenApp()
    {
        string exe = FindExe(new string[] { "Microsoft\\Edge\\Application\\msedge.exe", "Google\\Chrome\\Application\\chrome.exe" });
        try
        {
            if (exe != null) { Process.Start(exe, "--app=" + URL + " --window-size=1400,900"); return; }
        }
        catch { }
        OpenBrowser();
    }

    static void OpenBrowser()
    {
        try { Process.Start(URL); } catch (Exception ex) { Log("เปิดเบราว์เซอร์ไม่ได้: " + ex.Message); }
    }

    static void Balloon(string text, ToolTipIcon icon)
    {
        if (ui == null || tray == null) return;
        try
        {
            ui.BeginInvoke((MethodInvoker)delegate { tray.ShowBalloonTip(8000, "Service OPD 2Hr.", text, icon); });
        }
        catch { }
    }

    // ---------- log (ตัดไฟล์เมื่อเกิน 5 MB) ----------
    static void Log(string line)
    {
        if (LogFile == null) return;
        lock (LogLock)
        {
            try
            {
                FileInfo fi = new FileInfo(LogFile);
                if (fi.Exists && fi.Length > 5 * 1024 * 1024)
                {
                    string old = LogFile + ".old";
                    if (File.Exists(old)) File.Delete(old);
                    File.Move(LogFile, old);
                }
                File.AppendAllText(LogFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + line + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }
    }
}
