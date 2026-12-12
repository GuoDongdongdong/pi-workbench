using System;
using System.Configuration;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class WorkbenchLauncher : ApplicationContext
{
    private readonly Control ui = new Control();
    private readonly System.Windows.Forms.Timer idle = new System.Windows.Forms.Timer();
    private readonly ContextMenuStrip menu = new ContextMenuStrip();
    private readonly Icon icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    private readonly NotifyIcon tray;
    private readonly ToolStripItem browser;
    private Process service;
    private string startupError;
    private bool ready;
    private bool quitting;

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool first;
        using (var instance = new Mutex(true, @"Local\PiWorkbenchLauncher", out first))
        {
            if (!first)
            {
                OpenBrowser();
                return;
            }
            using (var launcher = new WorkbenchLauncher())
            {
                if (launcher.StartService()) Application.Run(launcher);
            }
        }
    }

    private WorkbenchLauncher()
    {
        // A hidden handle lets output callbacks update the tray on the UI thread.
        ui.CreateControl();
        browser = menu.Items.Add("打开 Pi 工作台", null, delegate { OpenBrowserAsync(); });
        browser.Enabled = false;
        menu.Items.Add("退出工作台", null, delegate { StopService(); });
        tray = new NotifyIcon { Icon = icon, Text = "正在启动 Pi 工作台…", ContextMenuStrip = menu, Visible = true };
        tray.DoubleClick += delegate { if (browser.Enabled) OpenBrowserAsync(); };
        idle.Tick += delegate { StopService(); };
    }

    private static ProcessStartInfo StartInfo(string mode)
    {
        var settings = ConfigurationManager.AppSettings;
        var node = settings["PiNode"];
        var script = settings["PiWorkspaceScript"];
        var project = settings["PiProjectDirectory"];
        var cli = settings["PiCLI"];
        if (!File.Exists(node) || !File.Exists(script) || !Directory.Exists(project))
            throw new InvalidOperationException("启动器路径已失效，请从项目目录重新安装。");

        var info = new ProcessStartInfo(node, Quote(script) + " " + mode + (mode == "app" && !String.IsNullOrEmpty(cli) ? " " + Quote(cli) : ""));
        info.WorkingDirectory = project;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.EnvironmentVariables["PATH"] = settings["PiPath"] ?? "";
        if (!String.IsNullOrEmpty(settings["PiAgentDirectory"]))
            info.EnvironmentVariables["PI_CODING_AGENT_DIR"] = settings["PiAgentDirectory"];
        return info;
    }

    private static string Quote(string value)
    {
        // Windows paths cannot contain quotes; double trailing backslashes before the closing quote.
        var trimmed = value.TrimEnd('\\');
        return "\"" + trimmed + new string('\\', 2 * (value.Length - trimmed.Length)) + "\"";
    }

    private bool StartService()
    {
        try
        {
            var info = StartInfo("app");
            info.EnvironmentVariables["PI_WORKSPACE_EXIT_WITH_BROWSER"] = "1";
            info.RedirectStandardInput = true;
            info.RedirectStandardOutput = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            var child = new Process { StartInfo = info };
            child.OutputDataReceived += (_, record) => {
                if (record.Data != null) OnUiThread(() => Receive(record.Data));
            };
            child.Exited += delegate {
                // Process exit can arrive before the last line of startup output.
                child.WaitForExit();
                OnUiThread(ServiceExited);
            };
            child.Start();
            service = child;
            child.BeginOutputReadLine();
            child.EnableRaisingEvents = true;
            return true;
        }
        catch (Exception error)
        {
            ShowError(error.Message);
            return false;
        }
    }

    private void Receive(string line)
    {
        if (quitting) return;
        switch (line)
        {
            case "PI_WORKSPACE_READY":
                // Give the default browser time to start, or an existing page time to reconnect after /reload.
                StartIdleTimer(30000);
                tray.Text = "Pi 工作台：localhost:3142";
                browser.Enabled = true;
                if (!ready) OpenBrowserAsync();
                ready = true;
                return;
            case "PI_WORKSPACE_BROWSER_OPEN":
                idle.Stop();
                return;
            case "PI_WORKSPACE_BROWSER_CLOSED":
                // A reload or navigation closes the old connection before the new one opens.
                StartIdleTimer(5000);
                return;
            case "PI_WORKSPACE_RESTARTING":
                idle.Stop();
                browser.Enabled = false;
                return;
        }
        if (!line.StartsWith("PI_WORKSPACE_ERROR:", StringComparison.Ordinal)) return;
        try { startupError = new JavaScriptSerializer().Deserialize<string>(line.Substring("PI_WORKSPACE_ERROR:".Length)); }
        catch (ArgumentException) { /* Keep the default startup error. */ }
        catch (InvalidOperationException) { /* Keep the default startup error. */ }
    }

    private void StartIdleTimer(int milliseconds)
    {
        idle.Stop();
        idle.Interval = milliseconds;
        idle.Start();
    }

    private void OnUiThread(Action action)
    {
        try { ui.BeginInvoke(action); }
        catch (InvalidOperationException) { /* The application is already exiting. */ }
    }

    private static void OpenBrowserAsync()
    {
        ThreadPool.QueueUserWorkItem(delegate { OpenBrowser(); });
    }

    private static void OpenBrowser()
    {
        try
        {
            using (var child = Process.Start(StartInfo("link")))
            {
                child.WaitForExit();
                if (child.ExitCode != 0) ShowError("未能打开浏览器，请确认工作台已启动。");
            }
        }
        catch (Exception error) { ShowError(error.Message); }
    }

    private void StopService()
    {
        if (quitting) return;
        quitting = true;
        idle.Stop();
        browser.Enabled = false;
        tray.Text = "正在退出 Pi 工作台…";
        // EOF shuts down the host and its active workers.
        service.StandardInput.Close();
    }

    private void ServiceExited()
    {
        service.Dispose();
        service = null;
        idle.Stop();
        if (!quitting) ShowError(startupError ?? (ready ? "本地服务已停止，请重新打开工作台。" : "无法启动工作台，请确认 3142 端口空闲且项目可用。"));
        ExitThread();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            if (service != null)
            {
                if (!quitting) service.StandardInput.Close();
                service.Dispose();
            }
            tray.Dispose();
            icon.Dispose();
            idle.Dispose();
            menu.Dispose();
            ui.Dispose();
        }
        base.Dispose(disposing);
    }

    private static void ShowError(string message)
    {
        MessageBox.Show(message, "Pi 工作台", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
}
