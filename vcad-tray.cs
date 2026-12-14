using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace VcadTray
{
    static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private const int Port = 5173;
        private static readonly string Url = "https://localhost:5173/";

        [STAThread]
        static void Main()
        {
            SetProcessDPIAware();

            bool createdNew;
            using (var mutex = new Mutex(true, "Local\\vcad_desktop_tray_launcher_v1", out createdNew))
            {
                if (!createdNew)
                {
                    if (IsPortListening(Port))
                    {
                        OpenBrowser();
                    }
                    else
                    {
                        MessageBox.Show(
                            "vcad 后台启动器已在运行中，请在任务栏右下角托盘区查看 vcad 图标。",
                            "vcad",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Information
                        );
                    }
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new TrayContext());
            }
        }

        internal static bool IsPortListening(int targetPort)
        {
            string[] addrs = { "127.0.0.1", "::1" };
            foreach (string addr in addrs)
            {
                try
                {
                    IPAddress ip = IPAddress.Parse(addr);
                    using (var client = new TcpClient(ip.AddressFamily))
                    {
                        IAsyncResult ar = client.BeginConnect(ip, targetPort, null, null);
                        bool ok = ar.AsyncWaitHandle.WaitOne(200, false);
                        if (ok && client.Connected)
                        {
                            client.EndConnect(ar);
                            return true;
                        }
                    }
                }
                catch
                {
                }
            }
            return false;
        }

        internal static void OpenBrowser()
        {
            try
            {
                Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("无法打开浏览器: " + ex.Message, "vcad", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    sealed class TrayContext : ApplicationContext
    {
        private readonly string _repoDir;
        private readonly string _appDir;
        private readonly string _viteEntry;
        private readonly string _pidFile;
        private readonly string _outLog;
        private readonly string _errLog;
        private readonly NotifyIcon _trayIcon;
        private readonly Control _uiInvoker;
        private readonly ToolStripMenuItem _statusItem;
        private readonly ToolStripMenuItem _openItem;
        private readonly ToolStripMenuItem _restartItem;
        private readonly ToolStripMenuItem _logItem;
        private readonly ToolStripMenuItem _exitItem;
        private readonly object _procLock = new object();

        private Process _viteProc;
        private StreamWriter _outWriter;
        private StreamWriter _errWriter;
        private volatile bool _exiting;
        private int _launchGeneration;

        public TrayContext()
        {
            _repoDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            _appDir = Path.Combine(_repoDir, "packages", "app");
            _viteEntry = Path.Combine(_appDir, "node_modules", "vite", "bin", "vite.js");
            _pidFile = Path.Combine(_repoDir, ".vcad-dev.pid");
            _outLog = Path.Combine(_repoDir, ".vcad-dev.log");
            _errLog = Path.Combine(_repoDir, ".vcad-dev.err.log");

            _uiInvoker = new Control();
            var unusedHandle = _uiInvoker.Handle;

            _statusItem = new ToolStripMenuItem("状态：正在启动...") { Enabled = false };
            _openItem = new ToolStripMenuItem("打开 3D 编辑器 (localhost:5173)", null, OnOpenClicked)
            {
                Font = new Font(SystemFonts.MenuFont, FontStyle.Bold)
            };
            _restartItem = new ToolStripMenuItem("重启本地服务", null, OnRestartClicked);
            _logItem = new ToolStripMenuItem("查看运行日志", null, OnOpenLogClicked);
            _exitItem = new ToolStripMenuItem("退出并停止服务", null, OnExitClicked);

            var menu = new ContextMenuStrip();
            menu.Items.Add(_statusItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(_openItem);
            menu.Items.Add(_restartItem);
            menu.Items.Add(_logItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(_exitItem);

            Icon icon = LoadAppIcon();
            _trayIcon = new NotifyIcon
            {
                Icon = icon,
                Text = "vcad 本地 3D 编辑器",
                ContextMenuStrip = menu,
                Visible = true
            };
            _trayIcon.MouseClick += OnTrayMouseClick;

            StartOrAttach(openBrowserWhenReady: true);
        }

        private Icon LoadAppIcon()
        {
            string iconPath = Path.Combine(_repoDir, "vcad.ico");
            if (File.Exists(iconPath))
            {
                try
                {
                    return new Icon(iconPath);
                }
                catch
                {
                }
            }
            try
            {
                return Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location) ?? SystemIcons.Application;
            }
            catch
            {
                return SystemIcons.Application;
            }
        }

        private void OnTrayMouseClick(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                OnOpenClicked(sender, EventArgs.Empty);
            }
        }

        private void OnOpenClicked(object sender, EventArgs e)
        {
            if (Program.IsPortListening(5173))
            {
                UpdateStatus("状态：运行中 (localhost:5173)", "vcad 本地 3D 编辑器 (运行中)");
                Program.OpenBrowser();
            }
            else
            {
                StartOrAttach(openBrowserWhenReady: true);
            }
        }

        private void OnRestartClicked(object sender, EventArgs e)
        {
            UpdateStatus("状态：正在重启...", "vcad 本地 3D 编辑器 (重启中)");
            ThreadPool.QueueUserWorkItem(_ =>
            {
                StopViteProcess();
                Thread.Sleep(400);
                InvokeUi(() => StartOrAttach(openBrowserWhenReady: false));
            });
        }

        private void OnOpenLogClicked(object sender, EventArgs e)
        {
            string target = File.Exists(_outLog) ? _outLog : _errLog;
            if (!File.Exists(target))
            {
                MessageBox.Show("暂无日志文件。", "vcad", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            try
            {
                Process.Start(new ProcessStartInfo("notepad.exe", "\"" + target + "\"") { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("无法打开日志: " + ex.Message, "vcad", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private void OnExitClicked(object sender, EventArgs e)
        {
            _exiting = true;
            _trayIcon.Visible = false;
            StopViteProcess();
            _trayIcon.Dispose();
            _uiInvoker.Dispose();
            ExitThread();
        }

        private void StartOrAttach(bool openBrowserWhenReady)
        {
            if (Program.IsPortListening(5173))
            {
                UpdateStatus("状态：运行中 (localhost:5173)", "vcad 本地 3D 编辑器 (运行中)");
                if (openBrowserWhenReady)
                {
                    Program.OpenBrowser();
                }
                return;
            }

            if (!File.Exists(_viteEntry))
            {
                UpdateStatus("状态：缺少 Vite 入口", "vcad 启动失败");
                MessageBox.Show("未找到 Vite 入口文件:\n" + _viteEntry, "vcad 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            string nodeExe = FindNodeExe();
            if (nodeExe == null)
            {
                UpdateStatus("状态：未找到 node.exe", "vcad 启动失败");
                MessageBox.Show("未找到 node.exe，请确认已安装 Node.js。", "vcad 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            int gen = Interlocked.Increment(ref _launchGeneration);
            UpdateStatus("状态：正在启动...", "vcad 本地 3D 编辑器 (启动中)");

            lock (_procLock)
            {
                CloseWriters();
                _outWriter = new StreamWriter(_outLog, false, new UTF8Encoding(false)) { AutoFlush = true };
                _errWriter = new StreamWriter(_errLog, false, new UTF8Encoding(false)) { AutoFlush = true };

                var psi = new ProcessStartInfo
                {
                    FileName = nodeExe,
                    Arguments = "\"" + _viteEntry + "\"",
                    WorkingDirectory = _appDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };

                var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                proc.OutputDataReceived += (s, ev) =>
                {
                    if (ev.Data != null)
                    {
                        lock (_procLock)
                        {
                            if (_outWriter != null) _outWriter.WriteLine(ev.Data);
                        }
                    }
                };
                proc.ErrorDataReceived += (s, ev) =>
                {
                    if (ev.Data != null)
                    {
                        lock (_procLock)
                        {
                            if (_errWriter != null) _errWriter.WriteLine(ev.Data);
                        }
                    }
                };
                proc.Exited += (s, ev) =>
                {
                    if (!_exiting && gen == _launchGeneration)
                    {
                        InvokeUi(() => UpdateStatus("状态：已停止（点击打开可重启）", "vcad 本地 3D 编辑器 (已停止)"));
                    }
                };

                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                _viteProc = proc;

                try
                {
                    File.WriteAllText(_pidFile, proc.Id.ToString(), Encoding.ASCII);
                }
                catch
                {
                }
            }

            ThreadPool.QueueUserWorkItem(_ =>
            {
                bool ready = false;
                for (int i = 0; i < 60; i++)
                {
                    if (_exiting || gen != _launchGeneration) return;
                    Process p;
                    lock (_procLock) { p = _viteProc; }
                    if (p == null || p.HasExited) break;
                    if (Program.IsPortListening(5173))
                    {
                        ready = true;
                        break;
                    }
                    Thread.Sleep(500);
                }

                if (_exiting || gen != _launchGeneration) return;

                InvokeUi(() =>
                {
                    if (ready)
                    {
                        UpdateStatus("状态：运行中 (localhost:5173)", "vcad 本地 3D 编辑器 (运行中)");
                        if (openBrowserWhenReady)
                        {
                            Program.OpenBrowser();
                        }
                        _trayIcon.ShowBalloonTip(2000, "vcad 已在后台运行", "左键点击托盘图标可打开编辑器，右键可重启或退出服务。", ToolTipIcon.Info);
                    }
                    else
                    {
                        UpdateStatus("状态：启动失败", "vcad 本地 3D 编辑器 (启动失败)");
                        MessageBox.Show("vcad 本地服务未能正常启动，请点击“查看运行日志”排查。", "vcad 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                });
            });
        }

        private void StopViteProcess()
        {
            Process procToStop = null;
            lock (_procLock)
            {
                procToStop = _viteProc;
                _viteProc = null;
            }

            if (procToStop != null)
            {
                KillPidTree(procToStop.Id);
                try
                {
                    if (!procToStop.HasExited)
                    {
                        procToStop.Kill();
                    }
                }
                catch
                {
                }
                try { procToStop.Dispose(); } catch { }
            }

            if (File.Exists(_pidFile))
            {
                try
                {
                    string txt = File.ReadAllText(_pidFile).Trim();
                    int pid;
                    if (int.TryParse(txt, out pid))
                    {
                        KillPidTree(pid);
                    }
                    File.Delete(_pidFile);
                }
                catch
                {
                }
            }

            lock (_procLock)
            {
                CloseWriters();
            }
        }

        private static void KillPidTree(int pid)
        {
            try
            {
                var p = Process.Start(new ProcessStartInfo
                {
                    FileName = "taskkill.exe",
                    Arguments = "/T /F /PID " + pid,
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
                if (p != null)
                {
                    p.WaitForExit(3000);
                    p.Dispose();
                }
            }
            catch
            {
            }
        }

        private void CloseWriters()
        {
            if (_outWriter != null)
            {
                try { _outWriter.Dispose(); } catch { }
                _outWriter = null;
            }
            if (_errWriter != null)
            {
                try { _errWriter.Dispose(); } catch { }
                _errWriter = null;
            }
        }

        private static string FindNodeExe()
        {
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(';'))
            {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                try
                {
                    string candidate = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch
                {
                }
            }
            string fallback = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            return File.Exists(fallback) ? fallback : null;
        }

        private void UpdateStatus(string menuText, string tooltipText)
        {
            _statusItem.Text = menuText;
            _trayIcon.Text = tooltipText.Length > 63 ? tooltipText.Substring(0, 63) : tooltipText;
        }

        private void InvokeUi(Action action)
        {
            if (_uiInvoker.IsDisposed || _exiting) return;
            try
            {
                if (_uiInvoker.IsHandleCreated)
                {
                    _uiInvoker.BeginInvoke(action);
                }
                else
                {
                    action();
                }
            }
            catch
            {
            }
        }
    }
}
