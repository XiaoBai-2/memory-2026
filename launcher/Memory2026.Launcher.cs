// 年度记忆 · Windows 离线启动器。
// 目标：用户不需要 Node、npm、命令行或 AI，双击即可填写并查看自己的年度网页。
// 启动器本身只依赖 Windows 自带的 .NET Framework；Node、ffmpeg 等运行时随离线包分发。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Memory2026Offline
{
    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        internal static void BootLog(string message)
        {
            // 启动早期出错时，正式的日志目录可能还没建好。把少量启动诊断写到程序目录，
            // 方便在无法弹出正常界面的电脑上定位问题；写不了就忽略，绝不影响启动。
            try
            {
                string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher-boot.log");
                File.AppendAllText(path, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine, new UTF8Encoding(false));
            }
            catch { }
        }

        [STAThread]
        private static void Main(string[] args)
        {
            bool noBrowser = Array.IndexOf(args, "--no-browser") >= 0;
            BootLog("启动 LOCALAPPDATA=" + Environment.GetEnvironmentVariable("LOCALAPPDATA")
                + " GetFolderPath=" + Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
                + " CWD=" + Environment.CurrentDirectory);
            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                Application.Run(new LauncherForm(noBrowser));
                BootLog("窗口正常关闭");
            }
            catch (Exception error)
            {
                BootLog("界面无法启动：" + error.ToString());
                throw;
            }
        }
    }

    internal sealed class LauncherForm : Form
    {
        private const string AppVersion = "1.0.0";
        private const string Wine = "#6D2432";
        private const string WineHover = "#57202B";
        private const string Ink = "#2B211F";
        private const string Muted = "#716762";
        private const string Page = "#F7F3ED";
        private const string Card = "#FFFFFF";
        private const string Line = "#E5DDD2";
        private const string OkGreen = "#2B6B4F";
        private const string ErrRed = "#A73937";

        private readonly bool _noBrowser;
        private readonly string _baseDir;
        private readonly string _appDir;
        private readonly string _dataDir;
        private readonly string _runtimeDir;
        private readonly string _workspace;
        private readonly string _nodeExe;
        private readonly string _ffmpegExe;
        private readonly string _ffprobeExe;
        private readonly string _logDir;
        private readonly string _logPath;
        private readonly List<string> _recentLog = new List<string>();
        private readonly object _logGate = new object();

        private Process _server;
        private string _editorUrl;
        private string _siteUrl;
        private bool _ready;
        private bool _busy;
        private bool _stopping;
        private bool _starting;
        private bool _closing;

        private Label _statusIcon;
        private Label _statusTitle;
        private Label _statusDetail;
        private Panel _statusPanel;
        private ProgressBar _progress;
        private Button _editButton;
        private Button _previewButton;
        private Button _exportButton;
        private Button _backupButton;
        private Button _folderButton;
        private Button _restoreButton;
        private Button _exitButton;
        private LinkLabel _logLink;
        private Label _versionLabel;

        public LauncherForm(bool noBrowser)
        {
            _noBrowser = noBrowser;
            _baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            _appDir = Path.Combine(_baseDir, "app");
            _runtimeDir = Path.Combine(_baseDir, "runtime");
            _dataDir = ResolveLocalDataDirectory();
            Program.BootLog("程序目录=" + _baseDir + " 数据目录=" + _dataDir);
            _workspace = Path.Combine(_dataDir, "workspace");
            _nodeExe = Path.Combine(_runtimeDir, "node", "node.exe");
            _ffmpegExe = Path.Combine(_runtimeDir, "ffmpeg", "ffmpeg.exe");
            _ffprobeExe = Path.Combine(_runtimeDir, "ffmpeg", "ffprobe.exe");
            _logDir = _dataDir;
            _logPath = Path.Combine(_logDir, "launcher.log");

            BuildUi();
            FormClosing += OnFormClosing;
        }

        private static string ResolveLocalDataDirectory()
        {
            // 正常情况直接用环境变量。GetFolderPath 在极少数受限或重定向的用户环境下会
            // 返回空字符串，那会让日志和内容目录意外落到当前工作目录；这里显式兜底。
            string root = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (string.IsNullOrEmpty(root))
            {
                root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            }
            if (string.IsNullOrEmpty(root))
            {
                string profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
                if (!string.IsNullOrEmpty(profile)) root = Path.Combine(profile, "AppData", "Local");
            }
            if (string.IsNullOrEmpty(root))
            {
                throw new InvalidOperationException("无法确定当前用户的本地数据目录，请检查 Windows 用户配置。");
            }
            return Path.Combine(root, "Memory2026");
        }

        // ------------------------------------------------------------------ 界面
        private static Font UiFont(float size, bool bold = false)
        {
            return new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Point);
        }

        private static Color Hex(string value)
        {
            return ColorTranslator.FromHtml(value);
        }

        private Button MakeButton(string text, int x, int y, int width, int height, bool primary, bool secondary = false)
        {
            Button b = new Button();
            b.Text = text;
            b.Font = UiFont(11f, primary);
            b.Location = new Point(x, y);
            b.Size = new Size(width, height);
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = secondary ? 1 : 0;
            b.FlatAppearance.BorderColor = Hex(Line);
            b.BackColor = primary ? Hex(Wine) : Hex(Card);
            b.ForeColor = primary ? Color.White : Hex(Ink);
            b.Cursor = Cursors.Hand;
            b.TabStop = true;
            b.UseVisualStyleBackColor = false;
            b.FlatAppearance.MouseOverBackColor = primary ? Hex(WineHover) : Color.FromArgb(245, 240, 233);
            b.FlatAppearance.MouseDownBackColor = primary ? Hex("#45151D") : Color.FromArgb(238, 230, 221);
            b.Visible = true;
            Controls.Add(b);
            return b;
        }

        private void BuildUi()
        {
            Text = "年度记忆 · 离线工作台";
            ClientSize = new Size(920, 690);
            MinimumSize = new Size(940, 750);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Hex(Page);
            ForeColor = Hex(Ink);
            Font = UiFont(10f);
            MaximizeBox = false;

            Label kicker = new Label();
            kicker.AutoSize = true;
            kicker.Text = "A YEAR OF YOUR OWN";
            kicker.Font = UiFont(8.5f, true);
            kicker.ForeColor = Hex("#A1846C");
            kicker.Location = new Point(40, 26);
            Controls.Add(kicker);

            Label title = new Label();
            title.AutoSize = true;
            title.Text = "年度记忆 · 离线工作台";
            title.Font = UiFont(25f, true);
            title.ForeColor = Hex(Ink);
            title.Location = new Point(36, 48);
            Controls.Add(title);

            Label lede = new Label();
            lede.AutoSize = false;
            lede.Text = "把今年的照片、声音和回答，做成只属于你的网页。不用安装其他软件，也不用会写代码。";
            lede.Font = UiFont(10.5f);
            lede.ForeColor = Hex(Muted);
            lede.Location = new Point(40, 102);
            lede.Size = new Size(830, 30);
            Controls.Add(lede);

            _statusPanel = new Panel();
            _statusPanel.Location = new Point(40, 146);
            _statusPanel.Size = new Size(840, 82);
            _statusPanel.BackColor = Color.FromArgb(248, 243, 234);
            _statusPanel.BorderStyle = BorderStyle.FixedSingle;
            Controls.Add(_statusPanel);

            _statusIcon = new Label();
            _statusIcon.AutoSize = true;
            _statusIcon.Text = "●";
            _statusIcon.Font = UiFont(13f);
            _statusIcon.ForeColor = Hex("#B79568");
            _statusIcon.Location = new Point(20, 24);
            _statusPanel.Controls.Add(_statusIcon);

            _statusTitle = new Label();
            _statusTitle.AutoSize = true;
            _statusTitle.Text = "正在准备离线工作区…";
            _statusTitle.Font = UiFont(12f, true);
            _statusTitle.ForeColor = Hex(Ink);
            _statusTitle.Location = new Point(52, 15);
            _statusPanel.Controls.Add(_statusTitle);

            _statusDetail = new Label();
            _statusDetail.AutoSize = false;
            _statusDetail.Text = "第一次打开需要几十秒，请稍等。";
            _statusDetail.Font = UiFont(9f);
            _statusDetail.ForeColor = Hex(Muted);
            _statusDetail.Location = new Point(53, 44);
            _statusDetail.Size = new Size(765, 28);
            _statusPanel.Controls.Add(_statusDetail);

            _progress = new ProgressBar();
            _progress.Location = new Point(40, 234);
            _progress.Size = new Size(840, 5);
            _progress.Style = ProgressBarStyle.Marquee;
            _progress.MarqueeAnimationSpeed = 24;
            _progress.Visible = false;
            Controls.Add(_progress);

            _editButton = MakeButton("打开编辑台，开始填写", 40, 256, 410, 58, true);
            _editButton.Click += delegate { OpenBrowser(_editorUrl, "编辑台还在准备，请稍等。"); };
            _previewButton = MakeButton("查看网页效果", 470, 256, 410, 58, false, true);
            _previewButton.Click += async delegate { await OpenSiteAsync(); };

            Label section = new Label();
            section.AutoSize = true;
            section.Text = "完成之后";
            section.Font = UiFont(10f, true);
            section.ForeColor = Hex(Muted);
            section.Location = new Point(42, 344);
            Controls.Add(section);

            _exportButton = MakeButton("导出一个独立网页", 40, 374, 410, 52, false, true);
            _exportButton.Click += async delegate { await ExportSiteAsync(); };
            _backupButton = MakeButton("备份我的内容（ZIP）", 470, 374, 410, 52, false, true);
            _backupButton.Click += async delegate { await BackupAsync(); };
            _folderButton = MakeButton("打开数据文件夹", 40, 436, 410, 46, false, true);
            _folderButton.Click += delegate { OpenFolder(); };
            _restoreButton = MakeButton("从备份恢复…", 470, 436, 410, 46, false, true);
            _restoreButton.Click += async delegate { await RestoreAsync(); };

            Label tip = new Label();
            tip.AutoSize = false;
            tip.Text = "你的文字、照片和视频只保存在这台电脑上。只有你主动导出并上传，别人才会看到。\n“导出网页”给你成品网站；“备份内容”给你以后换电脑或误删时恢复用的压缩包。";
            tip.Font = UiFont(9.2f);
            tip.ForeColor = Hex(Muted);
            tip.Location = new Point(42, 506);
            tip.Size = new Size(838, 50);
            Controls.Add(tip);

            Label rule = new Label();
            rule.BorderStyle = BorderStyle.Fixed3D;
            rule.AutoSize = false;
            rule.Location = new Point(40, 584);
            rule.Size = new Size(840, 2);
            Controls.Add(rule);

            _versionLabel = new Label();
            _versionLabel.AutoSize = false;
            _versionLabel.Text = "离线版 v" + AppVersion + " · 数据只在本机";
            _versionLabel.Font = UiFont(8.8f);
            _versionLabel.ForeColor = Hex("#8C817A");
            _versionLabel.Location = new Point(42, 604);
            _versionLabel.Size = new Size(520, 24);
            Controls.Add(_versionLabel);

            _logLink = new LinkLabel();
            _logLink.AutoSize = true;
            _logLink.Text = "查看诊断日志";
            _logLink.Font = UiFont(8.8f);
            _logLink.LinkColor = Hex(Muted);
            _logLink.ActiveLinkColor = Hex(Wine);
            _logLink.Location = new Point(42, 638);
            _logLink.Click += delegate { OpenPath(_logPath, "还没有诊断日志。"); };
            Controls.Add(_logLink);

            _exitButton = MakeButton("退出", 790, 616, 90, 36, false, true);
            _exitButton.Font = UiFont(9.5f);
            _exitButton.Click += delegate { Close(); };

            Label maker = new Label();
            maker.AutoSize = false;
            maker.Text = "网页由小白 · 公众号：小白的AI工具箱制作 · 原创不易，请勿倒卖";
            maker.Font = UiFont(8.8f);
            maker.ForeColor = Hex("#8C817A");
            maker.TextAlign = ContentAlignment.MiddleCenter;
            maker.Location = new Point(40, 660);
            maker.Size = new Size(840, 20);
            maker.Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            Controls.Add(maker);

            SetBusy(true);
            UpdateButtons();
        }

        private void SetStatus(string title, string detail, Color color)
        {
            if (_closing || IsDisposed) return;
            if (InvokeRequired)
            {
                if (!IsHandleCreated) return;
                BeginInvoke(new Action(delegate { SetStatus(title, detail, color); }));
                return;
            }
            _statusTitle.Text = title;
            _statusDetail.Text = detail ?? "";
            _statusIcon.ForeColor = color;
        }

        private void SetBusy(bool busy)
        {
            if (_closing || IsDisposed) return;
            if (InvokeRequired)
            {
                if (!IsHandleCreated) return;
                BeginInvoke(new Action(delegate { SetBusy(busy); }));
                return;
            }
            _busy = busy;
            _progress.Visible = busy;
            UpdateButtons();
        }

        private void UpdateButtons()
        {
            if (_closing || IsDisposed) return;
            if (InvokeRequired)
            {
                if (!IsHandleCreated) return;
                BeginInvoke(new Action(UpdateButtons));
                return;
            }
            bool idle = _ready && !_busy && !_stopping;
            _editButton.Enabled = idle;
            _previewButton.Enabled = idle;
            _exportButton.Enabled = idle;
            _backupButton.Enabled = idle;
            _folderButton.Enabled = !_busy && !_stopping;
            _restoreButton.Enabled = idle;
            _exitButton.Enabled = true;
            _editButton.BackColor = idle ? Hex(Wine) : Color.FromArgb(180, 158, 154);
            _editButton.ForeColor = Color.White;
            _previewButton.ForeColor = idle ? Hex(Ink) : Color.FromArgb(160, 150, 142);
            _exportButton.ForeColor = idle ? Hex(Ink) : Color.FromArgb(160, 150, 142);
            _backupButton.ForeColor = idle ? Hex(Ink) : Color.FromArgb(160, 150, 142);
            _folderButton.ForeColor = (!_busy && !_stopping) ? Hex(Ink) : Color.FromArgb(160, 150, 142);
            _restoreButton.ForeColor = idle ? Hex(Ink) : Color.FromArgb(160, 150, 142);
        }

        // ------------------------------------------------------------------ 日志
        private static void SafeFileAppend(string path, string text)
        {
            try { File.AppendAllText(path, text, new UTF8Encoding(false)); } catch { }
        }

        private void AppendLog(string line)
        {
            if (line == null) return;
            string clean = line.Replace("\0", "");
            lock (_logGate)
            {
                _recentLog.Add(clean);
                if (_recentLog.Count > 500) _recentLog.RemoveAt(0);
                try
                {
                    Directory.CreateDirectory(_logDir);
                    File.AppendAllText(_logPath, clean + Environment.NewLine, new UTF8Encoding(false));
                }
                catch { }
            }
        }

        private string TailLog(int lines)
        {
            lock (_logGate)
            {
                IEnumerable<string> picked = _recentLog.Skip(Math.Max(0, _recentLog.Count - lines));
                return string.Join(Environment.NewLine, picked.ToArray());
            }
        }

        private void PrepareLog()
        {
            try
            {
                Directory.CreateDirectory(_logDir);
                if (File.Exists(_logPath))
                {
                    FileInfo info = new FileInfo(_logPath);
                    if (info.Length > 2 * 1024 * 1024)
                    {
                        string old = _logPath + ".old";
                        if (File.Exists(old)) File.Delete(old);
                        File.Move(_logPath, old);
                    }
                }
                SafeFileAppend(_logPath, "===== 年度记忆离线启动器 v" + AppVersion + " · " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " =====" + Environment.NewLine);
            }
            catch { }
        }

        // ------------------------------------------------------------------ 启动
        protected override async void OnShown(EventArgs e)
        {
            base.OnShown(e);
            await StartAllAsync();
        }

        private async Task StartAllAsync()
        {
            if (_starting || _stopping || _closing) return;
            _starting = true;
            _ready = false;
            UpdateButtons();
            PrepareLog();
            SetStatus("正在准备离线工作区…", "第一次打开需要几十秒，请稍等。", Hex("#B79568"));
            SetBusy(true);
            WriteState(false, "", "", "");
            try
            {
                ValidateRuntime();
                SetStatus("正在整理文件和更新程序…", "你的照片、文字和视频不会被覆盖。", Hex("#B79568"));
                await Task.Run(new Action(RunWorkspaceSync));
                if (_closing) return;

                int editorPort;
                int sitePort;
                PickPorts(out editorPort, out sitePort);
                _editorUrl = "http://127.0.0.1:" + editorPort + "/";
                _siteUrl = "http://127.0.0.1:" + sitePort + "/";
                bool rebuildPending = File.Exists(Path.Combine(_workspace, ".memory-rebuild-needed"));
                StartServer(editorPort, sitePort);
                if (rebuildPending)
                {
                    SetStatus("正在更新网页预览…", "保留了你的全部内容，正在用新版程序重新生成网页，可能需要几十秒。", Hex("#B79568"));
                }
                else
                {
                    SetStatus("正在打开编辑台…", "程序和内容正在启动，通常只需几秒钟。", Hex("#B79568"));
                }
                await WaitForHttpAsync(_editorUrl + "api/state", rebuildPending ? 240000 : 90000);
                if (_closing) return;
                await WaitForHttpAsync(_siteUrl, rebuildPending ? 120000 : 45000);
                if (_closing) return;
                if (rebuildPending)
                {
                    // 重建成功后才清除标记；失败时下次启动仍会重试，且旧内容一直保留。
                    try { File.Delete(Path.Combine(_workspace, ".memory-rebuild-needed")); } catch { }
                }
                _ready = true;
                SetBusy(false);
                SetStatus("已就绪 · 只在这台电脑上运行", "点下面“打开编辑台”开始填写；每次修改后请点各项的保存按钮。不需要联网，也不需要登录。", Hex(OkGreen));
                WriteState(true, _editorUrl, _siteUrl, "");
                AppendLog("[启动器] 就绪：" + _editorUrl + " 预览：" + _siteUrl);
                if (!_noBrowser) OpenBrowser(_editorUrl, "");
            }
            catch (Exception error)
            {
                Program.BootLog("启动失败：" + error.ToString());
                AppendLog("[启动器错误] " + error.ToString());
                if (_closing || IsDisposed) return;
                string detail = error.Message;
                SetBusy(false);
                _ready = false;
                UpdateButtons();
                SetStatus("启动没有成功", "已保存的内容不会因此丢失。可以关闭后重新打开；如果仍不行，请查看诊断日志。", Hex(ErrRed));
                WriteState(false, _editorUrl ?? "", _siteUrl ?? "", error.Message);
                ShowErrorDetail("离线工作台没能启动", detail);
                StopServerBestEffort();
            }
            finally
            {
                _starting = false;
                if (!_closing && !IsDisposed) UpdateButtons();
            }
        }

        private void ValidateRuntime()
        {
            string[] needed = new string[] {
                _nodeExe, _ffmpegExe, _ffprobeExe,
                Path.Combine(_appDir, "scripts", "studio.mjs"),
                Path.Combine(_appDir, "scripts", "offline-workspace.mjs"),
                Path.Combine(_appDir, "offline-build.json")
            };
            foreach (string path in needed)
            {
                if (!File.Exists(path))
                {
                    throw new Exception("离线包不完整，缺少文件：" + Environment.NewLine + path + Environment.NewLine + "请把压缩包完整解压后再运行，不要只复制 exe。");
                }
            }
        }

        private void RunWorkspaceSync()
        {
            string args = Quote(Path.Combine(_appDir, "scripts", "offline-workspace.mjs")) +
                " --app " + Quote(_appDir) + " --workspace " + Quote(_workspace);
            ProcessStartInfo info = new ProcessStartInfo(_nodeExe, args);
            info.WorkingDirectory = _appDir;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.RedirectStandardInput = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            info.EnvironmentVariables["NODE_OPTIONS"] = "";
            info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
            StripPhotoOverrides(info);
            using (Process p = new Process())
            {
                p.StartInfo = info;
                p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) AppendLog("[准备] " + e.Data); };
                p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) AppendLog("[准备] " + e.Data); };
                p.Start();
                p.StandardInput.Close();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                p.WaitForExit();
                if (p.ExitCode != 0)
                {
                    throw new Exception("准备好工作区时出错（退出码 " + p.ExitCode + "）。" + Environment.NewLine + TailLog(8));
                }
            }
        }

        private static void StripPhotoOverrides(ProcessStartInfo info)
        {
            string[] names = new string[] {
                "PHOTOS_ALBUM", "PHOTOS_BOOK", "PHOTOS_DIR", "PHOTOS_CLIPS", "PHOTOS_CLIPS_DIR",
                "PHOTOS_QUESTIONS", "PHOTOS_AUDIO_DIR", "PHOTOS_COVERS_DIR",
                "PHOTOS_STANDALONE", "EDITOR_ACCESS_CODE", "EDITOR_SESSION_SECRET",
                "EDITOR_TRUST_PROXY", "PHOTOS_AUTOBUILD", "STUDIO_REBUILD", "PREVIEW_HOST",
                "PHOTOS_PORT", "PHOTOS_SITE_PORT", "EDITOR_HOST", "MEMORY_OFFLINE", "MEMORY_OFFLINE_HOST"
            };
            foreach (string name in names)
            {
                if (info.EnvironmentVariables.ContainsKey(name)) info.EnvironmentVariables.Remove(name);
            }
        }

        private void PickPorts(out int editorPort, out int sitePort)
        {
            editorPort = 5180;
            sitePort = 4180;
            if (IsFree(5180) && IsFree(4180)) return;
            TcpListener a = new TcpListener(IPAddress.Loopback, 0);
            TcpListener b = new TcpListener(IPAddress.Loopback, 0);
            try
            {
                a.Start();
                b.Start();
                editorPort = ((IPEndPoint)a.LocalEndpoint).Port;
                sitePort = ((IPEndPoint)b.LocalEndpoint).Port;
            }
            finally
            {
                try { a.Stop(); } catch { }
                try { b.Stop(); } catch { }
            }
        }

        private static bool IsFree(int port)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                return true;
            }
            catch { return false; }
            finally { if (listener != null) { try { listener.Stop(); } catch { } } }
        }

        private void StartServer(int editorPort, int sitePort)
        {
            ProcessStartInfo info = new ProcessStartInfo(_nodeExe, Quote(Path.Combine(_workspace, "scripts", "studio.mjs")));
            info.WorkingDirectory = _workspace;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.RedirectStandardInput = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            StripPhotoOverrides(info);
            info.EnvironmentVariables["PHOTOS_PORT"] = editorPort.ToString();
            info.EnvironmentVariables["PHOTOS_SITE_PORT"] = sitePort.ToString();
            info.EnvironmentVariables["EDITOR_HOST"] = "127.0.0.1";
            info.EnvironmentVariables["EDITOR_ACCESS_CODE"] = "";
            info.EnvironmentVariables["PHOTOS_AUTOBUILD"] = "1";
            info.EnvironmentVariables["PHOTOS_STANDALONE"] = "0";
            info.EnvironmentVariables["MEMORY_OFFLINE"] = "1";
            info.EnvironmentVariables["MEMORY_OFFLINE_HOST"] = "1";
            info.EnvironmentVariables["APP_BASE"] = "./";
            info.EnvironmentVariables["VITE_HASH_ROUTER"] = "1";
            info.EnvironmentVariables["FFMPEG_BIN"] = _ffmpegExe;
            info.EnvironmentVariables["FFPROBE_BIN"] = _ffprobeExe;
            info.EnvironmentVariables["NODE_OPTIONS"] = "";
            info.EnvironmentVariables["STUDIO_REBUILD"] =
                File.Exists(Path.Combine(_workspace, ".memory-rebuild-needed")) ? "1" : "0";
            if (info.EnvironmentVariables["STUDIO_REBUILD"] == "1") AppendLog("[启动器] 检测到程序更新，将用保留的内容重新生成预览网页。");

            Process p = new Process();
            p.StartInfo = info;
            p.EnableRaisingEvents = true;
            p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) AppendLog("[运行] " + e.Data); };
            p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) AppendLog("[运行] " + e.Data); };
            p.Exited += delegate
            {
                if (_stopping || _starting || _closing || IsDisposed || !IsHandleCreated) return;
                BeginInvoke(new Action(delegate
                {
                    if (_stopping || _starting || _closing || IsDisposed) return;
                    _ready = false;
                    SetStatus("编辑台已停止", "可以关闭本窗口后重新打开；之前保存的内容仍然在。", Hex(ErrRed));
                    UpdateButtons();
                }));
            };
            if (!p.Start()) throw new Exception("无法启动本地编辑台进程。");
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            _server = p;
            AppendLog("[启动器] 已启动本地服务，编辑端口 " + editorPort + "，预览端口 " + sitePort + "。");
        }

        private void WriteState(bool ready, string editorUrl, string siteUrl, string error)
        {
            try
            {
                Directory.CreateDirectory(_logDir);
                string json = "{\n" +
                    "  \"ready\": " + (ready ? "true" : "false") + ",\n" +
                    "  \"editorUrl\": " + JsonString(editorUrl) + ",\n" +
                    "  \"siteUrl\": " + JsonString(siteUrl) + ",\n" +
                    "  \"error\": " + JsonString(error) + ",\n" +
                    "  \"checkedAt\": " + JsonString(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")) + "\n" +
                    "}\n";
                File.WriteAllText(Path.Combine(_logDir, "launcher-state.json"), json, new UTF8Encoding(false));
            }
            catch { }
        }

        private async Task WaitForHttpAsync(string url, int timeoutMs)
        {
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                if (_server == null || _server.HasExited)
                {
                    throw new Exception("本地程序提前退出。" + Environment.NewLine + TailLog(10));
                }
                try
                {
                    HttpGet(url, 1600);
                    return;
                }
                catch { }
                await Task.Delay(350);
            }
            throw new Exception("等待本地网页就绪超时。" + Environment.NewLine + TailLog(10));
        }

        private static string HttpGet(string url, int timeoutMs)
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
            request.Proxy = null;
            request.Method = "GET";
            request.Timeout = timeoutMs;
            request.ReadWriteTimeout = timeoutMs;
            request.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (Stream stream = response.GetResponseStream())
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
            {
                return reader.ReadToEnd();
            }
        }

        private static void HttpPost(string url, int timeoutMs)
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
            request.Proxy = null;
            request.Method = "POST";
            request.ContentType = "application/json";
            request.Timeout = timeoutMs;
            request.ReadWriteTimeout = timeoutMs;
            request.ContentLength = 0;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (Stream stream = response.GetResponseStream()) { if (stream != null) stream.Close(); }
        }

        private async Task<bool> WaitForBuildAsync(int timeoutSeconds)
        {
            DateTime deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
            while (DateTime.UtcNow < deadline)
            {
                if (_server == null || _server.HasExited) return false;
                string json = null;
                try { json = HttpGet(_editorUrl + "api/build", 2500); }
                catch { }
                if (json == null) { await Task.Delay(700); continue; }
                Match running = Regex.Match(json, "\"running\"\\s*:\\s*(true|false)");
                Match queued = Regex.Match(json, "\"queued\"\\s*:\\s*(true|false)");
                bool isRunning = running.Success && running.Groups[1].Value == "true";
                bool isQueued = queued.Success && queued.Groups[1].Value == "true";
                if (!isRunning && !isQueued)
                {
                    if (Regex.IsMatch(json, "\"last\"\\s*:\\s*\\{[^}]*\"ok\"\\s*:\\s*false")) return false;
                    return true;
                }
                await Task.Delay(700);
            }
            return false;
        }

        // ------------------------------------------------------------------ 按钮动作
        private void OpenBrowser(string url, string missingMessage)
        {
            if (string.IsNullOrEmpty(url))
            {
                MessageBox.Show(this, missingMessage, "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (Exception error) { MessageBox.Show(this, "打不开浏览器：" + error.Message + "\n\n请手工在浏览器打开：" + url, "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }

        private async Task OpenSiteAsync()
        {
            if (!_ready || _busy) return;
            SetBusy(true);
            SetStatus("正在确认网页已是最新…", "如果你刚保存了内容，这里会等它自动更新完成。", Hex("#B79568"));
            bool ok = await WaitForBuildAsync(180);
            SetBusy(false);
            if (!ok)
            {
                SetStatus("网页没有更新成功", "编辑台还可以打开。请回到编辑台点“重新生成网页”，或查看诊断日志。", Hex(ErrRed));
                MessageBox.Show(this, "网页还没能更新成功。请先打开编辑台，点“重新生成网页”查看提示；已保存的文字和照片不会丢。", "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            SetStatus("已就绪 · 只在这台电脑上运行", "预览窗口会在浏览器里打开。", Hex(OkGreen));
            OpenBrowser(_siteUrl, "预览还没有准备好。");
        }

        private void OpenFolder()
        {
            try
            {
                Directory.CreateDirectory(_workspace);
                Process.Start(new ProcessStartInfo("explorer.exe", Quote(_workspace)) { UseShellExecute = true });
            }
            catch (Exception error) { MessageBox.Show(this, "打不开数据文件夹：" + error.Message, "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }

        private static void OpenPath(string path, string missingMessage)
        {
            if (!File.Exists(path))
            {
                MessageBox.Show(missingMessage, "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); }
            catch (Exception error) { MessageBox.Show("打开失败：" + error.Message + "\n" + path, "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }

        private async Task ExportSiteAsync()
        {
            if (!_ready || _busy) return;
            SetBusy(true);
            SetStatus("正在等最新内容生成网页…", "完成后再导出，这样网页里一定包含你刚刚保存的内容。", Hex("#B79568"));
            bool built = await WaitForBuildAsync(240);
            SetBusy(false);
            if (!built)
            {
                SetStatus("导出前等待网页更新失败", "请回到编辑台，点“重新生成网页”查看失败原因。", Hex(ErrRed));
                MessageBox.Show(this, "网页还没更新成功，现在导出会得到旧内容，所以先不导出。\n\n请打开编辑台，点“重新生成网页”，等状态变成“网页已更新”后再试。", "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            string dist = Path.Combine(_workspace, "dist");
            if (!File.Exists(Path.Combine(dist, "index.html")))
            {
                MessageBox.Show(this, "没有找到生成好的网页文件。请先在编辑台点“重新生成网页”。", "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            using (FolderBrowserDialog dialog = new FolderBrowserDialog())
            {
                dialog.Description = "选择保存位置。网页会放进该位置下一个新建的文件夹里。";
                dialog.ShowNewFolderButton = true;
                dialog.SelectedPath = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                string name = "年度记忆-网页-" + DateTime.Now.ToString("yyyyMMdd-HHmm");
                string destination = Path.Combine(dialog.SelectedPath, name);
                int suffix = 2;
                while (Directory.Exists(destination)) { destination = Path.Combine(dialog.SelectedPath, name + "-" + suffix); suffix += 1; }
                SetBusy(true);
                SetStatus("正在导出网页…", "只需要复制已经生成好的文件，不会改动你的内容。", Hex("#B79568"));
                try
                {
                    long bytes = 0;
                    int files = 0;
                    await Task.Run(new Action(delegate { CopyDirectoryCounted(dist, destination, out files, out bytes); }));
                    AppendLog("[导出] " + files + " 个文件，" + Math.Round(bytes / 1024.0 / 1024.0, 1) + " MB → " + destination);
                    SetBusy(false);
                    SetStatus("网页已导出", "一个独立、可上传的网站文件夹已经准备好。", Hex(OkGreen));
                    DialogResult answer = MessageBox.Show(this,
                        "已导出到：\n" + destination + "\n\n共有 " + files + " 个文件。\n\n上传到 GitHub Pages 时，请把这个文件夹里的全部内容传上去（index.html 要在最外层，不要把它再多套一层）。\n\n现在打开导出的文件夹吗？",
                        "导出完成",
                        MessageBoxButtons.YesNo,
                        MessageBoxIcon.Information);
                    if (answer == DialogResult.Yes)
                    {
                        try { Process.Start(new ProcessStartInfo("explorer.exe", Quote(destination)) { UseShellExecute = true }); } catch { }
                    }
                }
                catch (Exception error)
                {
                    AppendLog("[导出错误] " + error);
                    SetBusy(false);
                    SetStatus("导出没有成功", error.Message, Hex(ErrRed));
                    MessageBox.Show(this, "导出时遇到问题：\n" + error.Message + "\n\n可以换一个文件夹重试。你的原始内容没有改动。", "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }
        }

        private static void CopyDirectoryCounted(string source, string target, out int files, out long bytes)
        {
            files = 0;
            bytes = 0;
            if (!Directory.Exists(source)) throw new Exception("没有可导出的网页文件夹：" + source);
            Directory.CreateDirectory(target);
            string sourceFull = Path.GetFullPath(source).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            foreach (string file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
            {
                string full = Path.GetFullPath(file);
                if (!full.StartsWith(sourceFull, StringComparison.OrdinalIgnoreCase)) throw new Exception("导出源路径异常。");
                string rel = full.Substring(sourceFull.Length);
                string dest = Path.Combine(target, rel);
                Directory.CreateDirectory(Path.GetDirectoryName(dest));
                File.Copy(full, dest, false);
                files += 1;
                bytes += new FileInfo(full).Length;
            }
        }

        private static readonly string[] BackupRoots = new string[] {
            "src/data",
            "public/photos",
            "public/audio",
            "public/covers",
            "public/videos"
        };

        private async Task BackupAsync()
        {
            if (!_ready || _busy) return;
            using (SaveFileDialog dialog = new SaveFileDialog())
            {
                dialog.Title = "备份我的内容";
                dialog.Filter = "年度记忆备份 (*.zip)|*.zip";
                dialog.DefaultExt = "zip";
                dialog.AddExtension = true;
                dialog.OverwritePrompt = true;
                dialog.InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                dialog.FileName = "年度记忆-内容备份-" + DateTime.Now.ToString("yyyyMMdd-HHmm") + ".zip";
                dialog.RestoreDirectory = false;
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                string zipPath = dialog.FileName;
                SetBusy(true);
                SetStatus("正在备份你的内容…", "照片和视频较大时会多等一会儿，请不要关闭窗口。", Hex("#B79568"));
                try
                {
                    int files = 0;
                    long bytes = 0;
                    string error = await Task.Run(() =>
                    {
                        try
                        {
                            CreateBackupArchive(zipPath, _workspace, out files, out bytes);
                            return null;
                        }
                        catch (Exception ex) { return ex.Message; }
                    });
                    if (error != null) throw new Exception(error);
                    AppendLog("[备份] " + files + " 个文件，" + Math.Round(bytes / 1024.0 / 1024.0, 1) + " MB → " + zipPath);
                    SetBusy(false);
                    SetStatus("备份已经完成", "以后可以点“从备份恢复…”把文字、照片和视频找回来。", Hex(OkGreen));
                    MessageBox.Show(this,
                        "已把文字、照片、音频和视频备份到：\n" + zipPath + "\n\n共 " + files + " 个文件，约 " + Math.Round(bytes / 1024.0 / 1024.0, 1) + " MB。\n\n请把这个 ZIP 放在安全的位置。以后换电脑或误删文件时，可以用“从备份恢复…”。",
                        "备份完成",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information);
                }
                catch (Exception error)
                {
                    AppendLog("[备份错误] " + error);
                    SetBusy(false);
                    SetStatus("备份没有完成", "原始内容没有问题，可以换一个保存位置再试。", Hex(ErrRed));
                    MessageBox.Show(this, "备份时遇到问题：\n" + error.Message + "\n\n你的原始内容没有改动。", "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }
        }

        private static bool IsBackupFile(string relative)
        {
            string lower = relative.Replace('\\', '/').ToLowerInvariant();
            if (lower.EndsWith(".tmp") || lower.EndsWith(".bak")) return false;
            if (lower.StartsWith("src/data/")) return !lower.Substring("src/data/".Length).Contains("/");
            return false;
        }

        private static void CreateBackupArchive(string zipPath, string workspace, out int files, out long bytes)
        {
            files = 0;
            bytes = 0;
            string fullZip = Path.GetFullPath(zipPath);
            if (!Directory.Exists(workspace)) throw new Exception("找不到数据文件夹：" + workspace);
            string partial = fullZip + ".partial";
            if (File.Exists(partial)) File.Delete(partial);
            try
            {
                using (FileStream stream = new FileStream(partial, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None))
                using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Create))
                {
                    foreach (string root in BackupRoots)
                    {
                        string dir = Path.Combine(workspace, root.Replace('/', Path.DirectorySeparatorChar));
                        if (!Directory.Exists(dir)) continue;
                        foreach (string file in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories).OrderBy(x => x, StringComparer.OrdinalIgnoreCase))
                        {
                            string rel = file.Substring(workspace.Length).TrimStart(Path.DirectorySeparatorChar).Replace(Path.DirectorySeparatorChar, '/');
                            if (IsBackupFile(rel)) continue;
                            string entryName = rel;
                            ZipFileExtensions.CreateEntryFromFile(archive, file, entryName, CompressionLevel.Optimal);
                            files += 1;
                            bytes += new FileInfo(file).Length;
                        }
                    }
                    ZipArchiveEntry manifest = archive.CreateEntry("backup-manifest.json", CompressionLevel.Optimal);
                    using (StreamWriter writer = new StreamWriter(manifest.Open(), new UTF8Encoding(false)))
                    {
                        writer.Write("{\n  \"app\": \"memory-2026\",\n  \"format\": 1,\n  \"version\": \"" + AppVersion + "\",\n  \"createdAt\": \"" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "\",\n  \"files\": " + files + "\n}\n");
                    }
                }
                if (File.Exists(fullZip)) File.Delete(fullZip);
                File.Move(partial, fullZip);
            }
            catch
            {
                try { if (File.Exists(partial)) File.Delete(partial); } catch { }
                throw;
            }
        }

        private async Task RestoreAsync()
        {
            if (!_ready || _busy) return;
            string zipPath;
            using (OpenFileDialog dialog = new OpenFileDialog())
            {
                dialog.Title = "选择年度记忆备份";
                dialog.Filter = "年度记忆备份 (*.zip)|*.zip|所有文件 (*.*)|*.*";
                dialog.CheckFileExists = true;
                dialog.Multiselect = false;
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                zipPath = dialog.FileName;
            }
            DialogResult confirm = MessageBox.Show(this,
                "恢复会用备份里的文字、照片、音频和视频，替换现在的这些内容。\n\n恢复前，我们会先自动给当前内容做一份安全备份。程序本身不会回退。\n\n确定要从这个备份恢复吗？",
                "从备份恢复",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning);
            if (confirm != DialogResult.Yes) return;

            SetBusy(true);
            SetStatus("正在检查备份文件…", "先确认压缩包完整，再替换内容；这一步不会动你的原文件。", Hex("#B79568"));
            string safetyDir = Path.Combine(_logDir, "safety-backups");
            string stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
            int restoredFiles = 0;
            long restoredBytes = 0;
            string extractDir = Path.Combine(_logDir, "restore-" + stamp);
            bool needRestart = false;
            try
            {
                await Task.Run(new Action(delegate
                {
                    ValidateBackupArchive(zipPath);
                    ExtractBackupToStaging(zipPath, extractDir);
                }));
                StopServerBestEffort();
                _ready = false;
                UpdateButtons();
                await Task.Run(new Action(delegate
                {
                    Directory.CreateDirectory(safetyDir);
                    string safetyZip = Path.Combine(safetyDir, "恢复前自动备份-" + stamp + ".zip");
                    int ignoredFiles;
                    long ignoredBytes;
                    CreateBackupArchive(safetyZip, _workspace, out ignoredFiles, out ignoredBytes);
                    CopyStagedRestore(extractDir, _workspace, out restoredFiles, out restoredBytes);
                }));
                AppendLog("[恢复] 已恢复 " + restoredFiles + " 个文件；恢复前内容已自动备份到 " + safetyDir);
                await Task.Delay(300);
                if (_closing) return;
                _ready = false;
                await StartAllAsync();
                if (_closing) return;
                if (_ready)
                {
                    SetBusy(true);
                    SetStatus("正在用恢复的内容重新生成网页…", "文字和照片已经恢复，网页正在跟上。", Hex("#B79568"));
                    try { HttpPost(_editorUrl + "api/build", 5000); } catch { }
                    bool built = await WaitForBuildAsync(240);
                    SetBusy(false);
                    if (built)
                    {
                        SetStatus("恢复完成，网页已更新", "刷新浏览器里的年度册就能看到恢复后的内容。", Hex(OkGreen));
                        MessageBox.Show(this, "已恢复 " + restoredFiles + " 个文件。\n\n网页已经重新生成。\n恢复前的旧内容也自动备份到了：\n" + safetyDir + "\n\n（如果这个备份包来自另一台电脑，浏览器里可能还是旧预览，请按 Ctrl+F5 刷新或重新打开。）", "恢复完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                    else
                    {
                        SetStatus("内容已恢复，但网页重新生成失败", "请打开编辑台点“重新生成网页”查看原因；备份内容仍然在。", Hex(ErrRed));
                        MessageBox.Show(this, "文字和照片已经恢复，但网页重新生成没有成功。请打开编辑台点“重新生成网页”查看提示。\n\n恢复前的旧内容已备份到：\n" + safetyDir, "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                }
            }
            catch (Exception error)
            {
                AppendLog("[恢复错误] " + error);
                SetBusy(false);
                SetStatus("恢复没有完成", "没有替换完整，当前内容仍然可用；必要时可以再次打开工作台。", Hex(ErrRed));
                MessageBox.Show(this, "恢复时遇到问题：\n" + error.Message + "\n\n你的内容没有被完整替换。已保存的内容仍在原位置，自动安全备份在：\n" + safetyDir, "年度记忆", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                needRestart = !_ready && _server == null;
            }
            finally
            {
                try { if (Directory.Exists(extractDir)) Directory.Delete(extractDir, true); } catch { }
            }
            if (needRestart && !_closing) await StartAllAsync();
        }

        private static void ValidateBackupArchive(string zipPath)
        {
            if (!File.Exists(zipPath)) throw new Exception("找不到备份文件。");
            using (ZipArchive archive = ZipFile.OpenRead(zipPath))
            {
                int allowed = 0;
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string name = entry.FullName.Replace('\\', '/');
                    if (name.EndsWith("/")) continue;
                    if (name == "backup-manifest.json") continue;
                    if (!IsRestorablePath(name)) throw new Exception("这个压缩包不是年度记忆内容备份，或里面含有无法识别的文件：" + name);
                    allowed += 1;
                }
                if (allowed == 0) throw new Exception("备份里没有可恢复的文字、照片或视频。");
            }
        }

        private static bool IsRestorablePath(string name)
        {
            if (name.Contains("..") || name.StartsWith("/") || name.Contains(":")) return false;
            if (name.StartsWith("src/data/") && name.EndsWith(".json") && name.IndexOf('/', "src/data/".Length) < 0) return true;
            foreach (string root in new string[] { "public/photos/", "public/audio/", "public/covers/", "public/videos/" })
            {
                if (name.StartsWith(root) && name.Length > root.Length) return true;
            }
            return false;
        }

        private static void ExtractBackupToStaging(string zipPath, string staging)
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, true);
            Directory.CreateDirectory(staging);
            string stagingFull = Path.GetFullPath(staging).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            using (ZipArchive archive = ZipFile.OpenRead(zipPath))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string name = entry.FullName.Replace('\\', '/');
                    if (name.EndsWith("/")) continue;
                    if (!IsRestorablePath(name)) continue;
                    string dest = Path.GetFullPath(Path.Combine(staging, name.Replace('/', Path.DirectorySeparatorChar)));
                    if (!dest.StartsWith(stagingFull, StringComparison.OrdinalIgnoreCase)) throw new Exception("备份包内有异常路径。");
                    Directory.CreateDirectory(Path.GetDirectoryName(dest));
                    ZipFileExtensions.ExtractToFile(entry, dest, true);
                }
            }
        }

        private static void CopyStagedRestore(string staging, string workspace, out int files, out long bytes)
        {
            files = 0;
            bytes = 0;
            string stagingFull = Path.GetFullPath(staging).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string workspaceFull = Path.GetFullPath(workspace).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            foreach (string file in Directory.EnumerateFiles(staging, "*", SearchOption.AllDirectories))
            {
                string full = Path.GetFullPath(file);
                if (!full.StartsWith(stagingFull, StringComparison.OrdinalIgnoreCase)) throw new Exception("恢复暂存路径异常。");
                string rel = full.Substring(stagingFull.Length).Replace('\\', '/');
                if (!IsRestorablePath(rel)) continue;
                string dest = Path.GetFullPath(Path.Combine(workspace, rel.Replace('/', Path.DirectorySeparatorChar)));
                if (!dest.StartsWith(workspaceFull, StringComparison.OrdinalIgnoreCase)) throw new Exception("恢复目标路径异常。");
                Directory.CreateDirectory(Path.GetDirectoryName(dest));
                string temp = dest + ".restore-tmp";
                File.Copy(full, temp, true);
                if (File.Exists(dest)) File.Delete(dest);
                File.Move(temp, dest);
                files += 1;
                bytes += new FileInfo(dest).Length;
            }
        }

        // ------------------------------------------------------------------ 错误 / 关闭
        private void ShowErrorDetail(string title, string detail)
        {
            string log = TailLog(10);
            string text = detail;
            if (!string.IsNullOrEmpty(log) && !detail.Contains(log)) text += Environment.NewLine + Environment.NewLine + "最近的记录：" + Environment.NewLine + log;
            MessageBox.Show(this, text, title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }

        private void StopServerBestEffort()
        {
            _stopping = true;
            Process p = _server;
            _server = null;
            _ready = false;
            if (p != null)
            {
                try { if (!p.HasExited && p.StartInfo.RedirectStandardInput) p.StandardInput.Close(); } catch { }
                try { if (!p.WaitForExit(2600)) KillTree(p.Id); } catch { try { KillTree(p.Id); } catch { } }
                try { if (p.HasExited) p.WaitForExit(); } catch { }
                try { p.Dispose(); } catch { }
            }
            _stopping = false;
        }

        private static void KillTree(int pid)
        {
            try
            {
                ProcessStartInfo info = new ProcessStartInfo("taskkill.exe", "/PID " + pid + " /T /F");
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.RedirectStandardOutput = true;
                info.RedirectStandardError = true;
                using (Process kill = Process.Start(info))
                {
                    if (kill != null) { kill.StandardOutput.ReadToEnd(); kill.WaitForExit(4000); }
                }
            }
            catch { }
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (_stopping) return;
            _closing = true;
            _stopping = true;
            try { WriteState(false, "", "", "已关闭"); } catch { }
            try
            {
                Process p = _server;
                _server = null;
                _ready = false;
                if (p != null)
                {
                    try { if (!p.HasExited) p.StandardInput.Close(); } catch { }
                    try { if (!p.WaitForExit(1800)) KillTree(p.Id); } catch { try { KillTree(p.Id); } catch { } }
                    try { p.Dispose(); } catch { }
                }
            }
            catch { }
            AppendLog("[启动器] 已退出。" + Environment.NewLine);
        }

        // ------------------------------------------------------------------ 通用
        private static string Quote(string value)
        {
            if (value == null) return "\"\"";
            StringBuilder builder = new StringBuilder();
            builder.Append('"');
            int backslashes = 0;
            foreach (char c in value)
            {
                if (c == '\\') { backslashes += 1; }
                else if (c == '"')
                {
                    builder.Append('\\', backslashes * 2 + 1);
                    builder.Append('"');
                    backslashes = 0;
                }
                else
                {
                    if (backslashes > 0) { builder.Append('\\', backslashes); backslashes = 0; }
                    builder.Append(c);
                }
            }
            if (backslashes > 0) builder.Append('\\', backslashes * 2);
            builder.Append('"');
            return builder.ToString();
        }

        private static string JsonString(string value)
        {
            if (value == null) value = "";
            StringBuilder builder = new StringBuilder();
            builder.Append('"');
            foreach (char c in value)
            {
                switch (c)
                {
                    case '"': builder.Append("\\\""); break;
                    case '\\': builder.Append("\\\\"); break;
                    case '\n': builder.Append("\\n"); break;
                    case '\r': builder.Append("\\r"); break;
                    case '\t': builder.Append("\\t"); break;
                    default:
                        if (c < ' ') builder.Append("\\u").Append(((int)c).ToString("x4"));
                        else builder.Append(c);
                        break;
                }
            }
            builder.Append('"');
            return builder.ToString();
        }
    }
}
