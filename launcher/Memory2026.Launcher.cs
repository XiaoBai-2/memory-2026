// 年度记忆 · Windows 离线启动器。
// 目标：用户不需要 Node、npm、命令行或 AI，双击即可填写并查看自己的年度网页。
// 启动器本身只依赖 Windows 自带的 .NET Framework；Node、ffmpeg 等运行时随离线包分发。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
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

    // 启动窗口沿用编辑台的视觉语言：浅灰底、白色圆角卡片、酒红主按钮与灰色辅助文字。
    // 这里全部是自绘的 WinForms 控件，不引入任何第三方界面库，也不依赖 WebView2。
    internal static class LauncherPaint
    {
        internal static Color Hex(string value)
        {
            return ColorTranslator.FromHtml(value);
        }

        internal static GraphicsPath RoundRect(RectangleF bounds, float radius)
        {
            GraphicsPath path = new GraphicsPath();
            if (radius <= 0) { path.AddRectangle(bounds); return path; }
            float diameter = Math.Min(Math.Min(radius * 2f, bounds.Width), bounds.Height);
            RectangleF arc = new RectangleF(bounds.X, bounds.Y, diameter, diameter);
            path.AddArc(arc, 180, 90);
            arc.X = bounds.Right - diameter;
            path.AddArc(arc, 270, 90);
            arc.Y = bounds.Bottom - diameter;
            path.AddArc(arc, 0, 90);
            arc.X = bounds.Left;
            path.AddArc(arc, 90, 90);
            path.CloseFigure();
            return path;
        }
    }

    internal sealed class ModernButton : Button
    {
        private static readonly Color Wine = Color.FromArgb(125, 42, 53);
        private static readonly Color WineHover = Color.FromArgb(103, 34, 44);
        private static readonly Color WinePressed = Color.FromArgb(86, 29, 38);
        private static readonly Color Ink = Color.FromArgb(29, 29, 31);
        private static readonly Color Muted = Color.FromArgb(110, 110, 115);
        private static readonly Color SecondaryLine = Color.FromArgb(210, 210, 215);
        private static readonly Color DisabledInk = Color.FromArgb(174, 168, 166);
        private static readonly Color DisabledLine = Color.FromArgb(229, 229, 234);
        private static readonly Color DisabledWine = Color.FromArgb(206, 187, 191);

        internal bool Primary;
        internal bool Ghost;
        internal Color SurfaceColor = Color.FromArgb(245, 245, 247);
        private bool _hover;
        private bool _pressed;

        internal ModernButton()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
            UseVisualStyleBackColor = false;
            Cursor = Cursors.Hand;
            TabStop = true;
            BackColor = SurfaceColor;
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            _hover = true;
            Invalidate();
            base.OnMouseEnter(e);
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            _hover = false;
            _pressed = false;
            Invalidate();
            base.OnMouseLeave(e);
        }

        protected override void OnMouseDown(MouseEventArgs mevent)
        {
            if (mevent.Button == MouseButtons.Left) _pressed = true;
            Invalidate();
            base.OnMouseDown(mevent);
        }

        protected override void OnMouseUp(MouseEventArgs mevent)
        {
            _pressed = false;
            Invalidate();
            base.OnMouseUp(mevent);
        }

        protected override void OnMouseCaptureChanged(EventArgs e)
        {
            if (!Capture) _pressed = false;
            Invalidate();
            base.OnMouseCaptureChanged(e);
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Space || e.KeyCode == Keys.Enter) { _pressed = true; Invalidate(); }
            base.OnKeyDown(e);
        }

        protected override void OnKeyUp(KeyEventArgs e)
        {
            _pressed = false;
            Invalidate();
            base.OnKeyUp(e);
        }

        protected override void OnEnabledChanged(EventArgs e)
        {
            _hover = false;
            _pressed = false;
            Invalidate();
            base.OnEnabledChanged(e);
        }

        protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
        protected override void OnLostFocus(EventArgs e) { _pressed = false; Invalidate(); base.OnLostFocus(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.Clear(SurfaceColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;

            RectangleF rect = new RectangleF(0.5f, 0.5f, Width - 1f, Height - 1f);
            float radius = Height / 2f;
            using (GraphicsPath path = LauncherPaint.RoundRect(rect, radius))
            {
                if (Primary)
                {
                    Color fill = !Enabled ? DisabledWine : (_pressed ? WinePressed : (_hover ? WineHover : Wine));
                    using (SolidBrush brush = new SolidBrush(fill)) g.FillPath(brush, path);
                }
                else if (Ghost)
                {
                    Color fill = _pressed ? Color.FromArgb(241, 235, 236) : Color.FromArgb(246, 241, 242);
                    if ((_hover || _pressed) && Enabled)
                    {
                        using (SolidBrush brush = new SolidBrush(fill)) g.FillPath(brush, path);
                    }
                }
                else
                {
                    Color fill = !Enabled ? CardColor() : (_pressed ? Color.FromArgb(242, 242, 244) : (_hover ? Color.FromArgb(250, 250, 252) : CardColor()));
                    Color border = !Enabled ? DisabledLine : (_hover ? Color.FromArgb(184, 184, 191) : SecondaryLine);
                    using (SolidBrush brush = new SolidBrush(fill)) g.FillPath(brush, path);
                    using (Pen pen = new Pen(border, 1f)) g.DrawPath(pen, path);
                }

                if (Focused && ShowFocusCues)
                {
                    RectangleF focusRect = new RectangleF(4f, 4f, Math.Max(1f, Width - 8f), Math.Max(1f, Height - 8f));
                    using (GraphicsPath focusPath = LauncherPaint.RoundRect(focusRect, Math.Max(2f, radius - 4f)))
                    using (Pen focusPen = new Pen(Primary ? Color.FromArgb(190, 255, 255, 255) : Color.FromArgb(150, 125, 42, 53), 1f))
                    {
                        focusPen.DashStyle = DashStyle.Dot;
                        g.DrawPath(focusPen, focusPath);
                    }
                }
            }

            Color textColor;
            if (!Enabled) textColor = DisabledInk;
            else if (Primary) textColor = Color.White;
            else if (Ghost) textColor = _hover ? Wine : Muted;
            else textColor = Ink;
            TextRenderer.DrawText(g, Text, Font, new Rectangle(0, 0, Width, Height), textColor,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine |
                TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis);
        }

        private static Color CardColor() { return Color.FromArgb(255, 255, 255); }
    }

    internal sealed class RoundedPanel : Panel
    {
        internal readonly Color FillColor;
        internal readonly Color BorderColor;
        internal readonly float Radius;

        internal RoundedPanel(Color surface, Color fill, Color border, float radius)
        {
            BackColor = surface;
            FillColor = fill;
            BorderColor = border;
            Radius = radius;
            DoubleBuffered = true;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.Clear(BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            RectangleF bounds = new RectangleF(0.5f, 0.5f, Width - 1f, Height - 1f);
            using (GraphicsPath path = LauncherPaint.RoundRect(bounds, Radius))
            {
                using (SolidBrush brush = new SolidBrush(FillColor)) g.FillPath(brush, path);
                using (Pen pen = new Pen(BorderColor, 1f)) g.DrawPath(pen, path);
            }
            base.OnPaint(e);
        }
    }

    internal sealed class TopBarPanel : Panel
    {
        internal TopBarPanel()
        {
            DoubleBuffered = true;
            ResizeRedraw = true;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (Pen pen = new Pen(Color.FromArgb(229, 229, 234), 1f))
            {
                e.Graphics.DrawLine(pen, 0, Height - 1, Width, Height - 1);
            }
        }
    }

    internal sealed class StatusDot : Control
    {
        internal StatusDot()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            TabStop = false;
        }

        protected override void OnForeColorChanged(EventArgs e)
        {
            Invalidate();
            base.OnForeColorChanged(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.Clear(BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float size = 8f;
            using (SolidBrush brush = new SolidBrush(ForeColor))
            {
                g.FillEllipse(brush, (Width - size) / 2f, (Height - size) / 2f, size, size);
            }
        }
    }

    // 顶部“仅保存在这台电脑”徽章。圆角、圆点和文字全部自绘，
    // 不叠放带矩形底色的子控件，避免白色方块盖住圆角。
    internal sealed class LocalBadge : Control
    {
        private readonly Font _font;
        private readonly Color _textColor;
        private static readonly Color DotColor = Color.FromArgb(36, 138, 61);

        internal LocalBadge(Color surface, Color textColor)
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = surface;
            _textColor = textColor;
            TabStop = false;
            _font = new Font("Microsoft YaHei UI", 8.6f, FontStyle.Regular, GraphicsUnit.Point);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.Clear(BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            RectangleF bounds = new RectangleF(0.5f, 0.5f, Width - 1f, Height - 1f);
            using (GraphicsPath path = LauncherPaint.RoundRect(bounds, 16f))
            {
                using (SolidBrush brush = new SolidBrush(Color.White)) g.FillPath(brush, path);
                using (Pen pen = new Pen(Color.FromArgb(229, 229, 234), 1f)) g.DrawPath(pen, path);
            }
            using (SolidBrush brush = new SolidBrush(DotColor))
                g.FillEllipse(brush, 15f, (Height - 8f) / 2f, 8f, 8f);
            TextRenderer.DrawText(g, "仅保存在这台电脑", _font,
                new Rectangle(32, 0, Width - 38, Height), _textColor,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine |
                TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) _font.Dispose();
            base.Dispose(disposing);
        }
    }

    internal sealed class SealMark : Control
    {
        private readonly Font _font;

        internal SealMark()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = Color.White;
            TabStop = false;
            _font = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold, GraphicsUnit.Point);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.Clear(BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (GraphicsPath path = LauncherPaint.RoundRect(new RectangleF(0, 0, Width, Height), 7f))
            using (SolidBrush brush = new SolidBrush(Color.FromArgb(125, 42, 53)))
                g.FillPath(brush, path);
            TextRenderer.DrawText(g, "年", _font, new Rectangle(0, 0, Width, Height), Color.White,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) _font.Dispose();
            base.Dispose(disposing);
        }
    }

    internal sealed class ActivityBar : Control
    {
        private readonly System.Windows.Forms.Timer _timer;
        private float _offset = -100f;

        internal ActivityBar()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            TabStop = false;
            BackColor = Color.White;
            _timer = new System.Windows.Forms.Timer();
            _timer.Interval = 24;
            _timer.Tick += delegate
            {
                float barWidth = Math.Min(110f, Math.Max(42f, Width * 0.14f));
                _offset += 7f;
                if (_offset > Width) _offset = -barWidth;
                Invalidate();
            };
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            base.OnVisibleChanged(e);
            if (Visible) _timer.Start(); else _timer.Stop();
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.Clear(BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float height = Math.Max(2f, Height);
            using (SolidBrush track = new SolidBrush(Color.FromArgb(236, 236, 239)))
                g.FillRectangle(track, 0, 0, Width, height);
            if (!Visible) return;
            float barWidth = Math.Min(110f, Math.Max(42f, Width * 0.14f));
            using (GraphicsPath path = LauncherPaint.RoundRect(new RectangleF(_offset, 0, barWidth, height), height / 2f))
            using (SolidBrush mover = new SolidBrush(Color.FromArgb(125, 42, 53)))
                g.FillPath(mover, path);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _timer.Stop();
                _timer.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    internal sealed class LauncherForm : Form
    {
        private const string AppVersion = "1.0.0";
        private const string Wine = "#7D2A35";
        private const string Ink = "#1D1D1F";
        private const string Muted = "#6E6E73";
        private const string Faint = "#86868B";
        private const string Page = "#F5F5F7";
        private const string Card = "#FFFFFF";
        private const string Line = "#D2D2D7";
        private const string LineSoft = "#E5E5EA";
        private const string OkGreen = "#248A3D";
        private const string ErrRed = "#D70015";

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
        private bool _phoneShareEnabled;
        private string _phoneCode = "";
        private string _phoneSecret = "";
        private string _phoneShareUrl = "";

        private StatusDot _statusIcon;
        private Label _statusTitle;
        private Label _statusDetail;
        private RoundedPanel _statusPanel;
        private ActivityBar _progress;
        private ModernButton _editButton;
        private ModernButton _previewButton;
        private ModernButton _exportButton;
        private ModernButton _backupButton;
        private ModernButton _folderButton;
        private ModernButton _restoreButton;
        private ModernButton _exitButton;
        private ModernButton _phoneButton;
        private ToolTip _phoneTip;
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

        private ModernButton MakeButton(string text, int x, int y, int width, int height, bool primary, bool secondary = false)
        {
            ModernButton b = new ModernButton();
            b.Text = text;
            b.Font = UiFont(primary ? 10.6f : 10f, primary);
            b.Location = new Point(x, y);
            b.Size = new Size(width, height);
            b.Primary = primary;
            b.Ghost = false;
            b.SurfaceColor = Hex(Page);
            b.Visible = true;
            Controls.Add(b);
            return b;
        }

        private void BuildUi()
        {
            Text = "年度记忆 · 离线工作台";
            ClientSize = new Size(960, 784);
            MinimumSize = new Size(980, 850);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Hex(Page);
            ForeColor = Hex(Ink);
            Font = UiFont(10f);
            MaximizeBox = false;

            // 顶栏：白底、底部细线、左侧印章与栏目名、右侧本地保存提示。
            TopBarPanel topBar = new TopBarPanel();
            topBar.Location = new Point(0, 0);
            topBar.Size = new Size(960, 64);
            topBar.BackColor = Color.White;
            topBar.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
            Controls.Add(topBar);

            SealMark seal = new SealMark();
            seal.Location = new Point(40, 15);
            seal.Size = new Size(34, 34);
            topBar.Controls.Add(seal);

            Label brand = new Label();
            brand.AutoSize = true;
            brand.Text = "年度记忆";
            brand.Font = UiFont(13.5f, true);
            brand.ForeColor = Hex(Ink);
            brand.BackColor = Color.White;
            brand.Location = new Point(86, 11);
            topBar.Controls.Add(brand);

            Label brandSub = new Label();
            brandSub.AutoSize = true;
            brandSub.Text = "离线工作台";
            brandSub.Font = UiFont(8.6f);
            brandSub.ForeColor = Hex(Faint);
            brandSub.BackColor = Color.White;
            brandSub.Location = new Point(88, 36);
            topBar.Controls.Add(brandSub);

            LocalBadge localPill = new LocalBadge(Hex(Page), Hex(Muted));
            localPill.Location = new Point(740, 16);
            localPill.Size = new Size(180, 32);
            localPill.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            topBar.Controls.Add(localPill);

            // 标题区：延续编辑台的留白和字号层级。
            Label kicker = new Label();
            kicker.AutoSize = true;
            kicker.Text = "A YEAR OF YOUR OWN";
            kicker.Font = UiFont(8.2f, true);
            kicker.ForeColor = Hex(Wine);
            kicker.Location = new Point(42, 92);
            Controls.Add(kicker);

            Label title = new Label();
            title.AutoSize = true;
            title.Text = "把这一年，做成你的网页。";
            title.Font = UiFont(25f, true);
            title.ForeColor = Hex(Ink);
            title.Location = new Point(38, 114);
            Controls.Add(title);

            Label lede = new Label();
            lede.AutoSize = false;
            lede.Text = "把今年的照片、声音和回答，做成只属于你的网页。不用安装其他软件，也不用会写代码。";
            lede.Font = UiFont(10.3f);
            lede.ForeColor = Hex(Muted);
            lede.Location = new Point(42, 168);
            lede.Size = new Size(860, 28);
            Controls.Add(lede);

            // 状态卡片。
            _statusPanel = new RoundedPanel(Hex(Page), Color.White, Hex(LineSoft), 18f);
            _statusPanel.Location = new Point(40, 210);
            _statusPanel.Size = new Size(880, 96);
            Controls.Add(_statusPanel);

            _statusIcon = new StatusDot();
            _statusIcon.BackColor = Color.White;
            _statusIcon.ForeColor = Hex("#B79568");
            _statusIcon.Location = new Point(24, 26);
            _statusIcon.Size = new Size(14, 14);
            _statusPanel.Controls.Add(_statusIcon);

            _statusTitle = new Label();
            _statusTitle.AutoSize = true;
            _statusTitle.Text = "正在准备离线工作区…";
            _statusTitle.Font = UiFont(11.5f, true);
            _statusTitle.ForeColor = Hex(Ink);
            _statusTitle.BackColor = Color.White;
            _statusTitle.Location = new Point(49, 20);
            _statusPanel.Controls.Add(_statusTitle);

            _statusDetail = new Label();
            _statusDetail.AutoSize = false;
            _statusDetail.Text = "第一次打开需要几十秒，请稍等。";
            _statusDetail.Font = UiFont(9.2f);
            _statusDetail.ForeColor = Hex(Muted);
            _statusDetail.BackColor = Color.White;
            _statusDetail.Location = new Point(50, 49);
            _statusDetail.Size = new Size(626, 26);
            _statusPanel.Controls.Add(_statusDetail);

            _progress = new ActivityBar();
            _progress.Location = new Point(24, 87);
            _progress.Size = new Size(832, 3);
            _progress.BackColor = Color.White;
            _progress.Visible = false;
            _statusPanel.Controls.Add(_progress);

            // 手机填写：开启时临时把编辑台开放给同一 WiFi 下的手机，关闭后立即收回。
            _phoneButton = MakeButton("开启手机填写", 696, 28, 160, 38, false, true);
            _phoneButton.Font = UiFont(9.2f, true);
            _phoneButton.SurfaceColor = Color.White;
            _phoneButton.Click += async delegate { await TogglePhoneShareAsync(); };
            _statusPanel.Controls.Add(_phoneButton);
            _phoneTip = new ToolTip();
            _phoneTip.SetToolTip(_phoneButton, "同一个 WiFi 下，用手机扫码填写文字、上传照片和视频。");

            // 主操作：并排两个药丸形按钮。
            _editButton = MakeButton("打开编辑台，开始填写", 40, 328, 432, 54, true);
            _editButton.Click += delegate { OpenBrowser(_editorUrl, "编辑台还在准备，请稍等。"); };
            _previewButton = MakeButton("查看网页效果", 488, 328, 432, 54, false, true);
            _previewButton.Click += async delegate { await OpenSiteAsync(); };

            Label section = new Label();
            section.AutoSize = true;
            section.Text = "完成之后";
            section.Font = UiFont(9.6f, true);
            section.ForeColor = Hex(Faint);
            section.Location = new Point(42, 414);
            Controls.Add(section);

            RoundedPanel actions = new RoundedPanel(Hex(Page), Color.White, Hex(LineSoft), 18f);
            actions.Location = new Point(40, 442);
            actions.Size = new Size(880, 152);
            Controls.Add(actions);

            _exportButton = MakeButton("导出一个独立网页", 24, 18, 400, 48, false, true);
            _exportButton.SurfaceColor = Color.White;
            _exportButton.Click += async delegate { await ExportSiteAsync(); };
            actions.Controls.Add(_exportButton);

            _backupButton = MakeButton("备份我的内容（ZIP）", 456, 18, 400, 48, false, true);
            _backupButton.SurfaceColor = Color.White;
            _backupButton.Click += async delegate { await BackupAsync(); };
            actions.Controls.Add(_backupButton);

            _folderButton = MakeButton("打开数据文件夹", 24, 80, 400, 44, false, true);
            _folderButton.SurfaceColor = Color.White;
            _folderButton.Click += delegate { OpenFolder(); };
            actions.Controls.Add(_folderButton);

            _restoreButton = MakeButton("从备份恢复…", 456, 80, 400, 44, false, true);
            _restoreButton.SurfaceColor = Color.White;
            _restoreButton.Click += async delegate { await RestoreAsync(); };
            actions.Controls.Add(_restoreButton);

            Label tip = new Label();
            tip.AutoSize = false;
            tip.Text = "你的文字、照片和视频只保存在这台电脑上。只有你主动导出并上传，别人才会看到。\r\n“导出网页”给你成品网站；“备份内容”给你以后换电脑或误删时恢复用的压缩包。";
            tip.Font = UiFont(9f);
            tip.ForeColor = Hex(Muted);
            tip.Location = new Point(42, 612);
            tip.Size = new Size(878, 48);
            Controls.Add(tip);

            Panel rule = new Panel();
            rule.BackColor = Hex(LineSoft);
            rule.Location = new Point(42, 684);
            rule.Size = new Size(876, 1);
            Controls.Add(rule);

            _versionLabel = new Label();
            _versionLabel.AutoSize = false;
            _versionLabel.Text = "离线版 v" + AppVersion + " · 数据只在本机";
            _versionLabel.Font = UiFont(8.6f);
            _versionLabel.ForeColor = Hex(Faint);
            _versionLabel.Location = new Point(42, 700);
            _versionLabel.Size = new Size(250, 24);
            Controls.Add(_versionLabel);

            _logLink = new LinkLabel();
            _logLink.AutoSize = true;
            _logLink.Text = "查看诊断日志";
            _logLink.Font = UiFont(8.6f);
            _logLink.LinkColor = Hex(Muted);
            _logLink.ActiveLinkColor = Hex(Wine);
            _logLink.Location = new Point(286, 702);
            _logLink.Click += delegate { OpenPath(_logPath, "还没有诊断日志。"); };
            Controls.Add(_logLink);

            _exitButton = MakeButton("退出", 824, 696, 94, 36, false, true);
            _exitButton.Font = UiFont(9.2f);
            _exitButton.Click += delegate { Close(); };

            Label maker = new Label();
            maker.AutoSize = false;
            maker.Text = "网页由小白 · 公众号：小白的AI工具箱制作";
            maker.Font = UiFont(8.4f);
            maker.ForeColor = Hex(Faint);
            maker.TextAlign = ContentAlignment.MiddleCenter;
            maker.Location = new Point(40, 748);
            maker.Size = new Size(880, 20);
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
            _phoneButton.Enabled = idle;
            _phoneButton.Text = _phoneShareEnabled ? "关闭手机填写" : "开启手机填写";
            _phoneButton.Primary = _phoneShareEnabled;
            _phoneButton.SurfaceColor = Color.White;
            _phoneButton.Invalidate();
            _editButton.Invalidate();
            _previewButton.Invalidate();
            _exportButton.Invalidate();
            _backupButton.Invalidate();
            _folderButton.Invalidate();
            _restoreButton.Invalidate();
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
                _phoneShareUrl = _editorUrl + "phone-share";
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
                if (_phoneShareEnabled)
                {
                    SetStatus("手机填写已开启 · 同一个 WiFi 可以填写", "临时口令 " + _phoneCode + " · 用完请点右侧“关闭手机填写”，或在电脑上退出工作台。", Hex(OkGreen));
                }
                else
                {
                    SetStatus("已就绪 · 只在这台电脑上运行", "点下面“打开编辑台”开始填写；同一个 WiFi 下，可用右侧“开启手机填写”传文字和照片。", Hex(OkGreen));
                }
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
                "PHOTOS_PORT", "PHOTOS_SITE_PORT", "EDITOR_HOST", "MEMORY_OFFLINE", "MEMORY_OFFLINE_HOST",
                "EDITOR_PHONE_SHARE"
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
            info.EnvironmentVariables["EDITOR_HOST"] = _phoneShareEnabled ? "0.0.0.0" : "127.0.0.1";
            info.EnvironmentVariables["EDITOR_ACCESS_CODE"] = _phoneShareEnabled ? _phoneCode : "";
            info.EnvironmentVariables["EDITOR_SESSION_SECRET"] = _phoneShareEnabled ? _phoneSecret : "";
            info.EnvironmentVariables["EDITOR_PHONE_SHARE"] = _phoneShareEnabled ? "1" : "0";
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
            AppendLog("[启动器] 已启动本地服务，编辑端口 " + editorPort + "，预览端口 " + sitePort +
                (_phoneShareEnabled ? "（手机填写临时开启，仅同一 WiFi）" : "（仅本机）") + "。");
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
        private static string GeneratePhoneCode()
        {
            const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
            byte[] bytes = new byte[8];
            using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            StringBuilder builder = new StringBuilder();
            for (int i = 0; i < bytes.Length; i++)
            {
                if (i == 4) builder.Append('-');
                builder.Append(alphabet[bytes[i] % alphabet.Length]);
            }
            return builder.ToString();
        }

        private static string GeneratePhoneSecret()
        {
            byte[] bytes = new byte[32];
            using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            return Convert.ToBase64String(bytes);
        }

        private bool ConfirmPhoneShare(bool enabling)
        {
            string text;
            if (enabling)
            {
                text = "开启手机填写后，同一个 WiFi 下的手机扫一下二维码，再输入电脑上的临时口令，就能进入编辑台填写文字、上传照片和视频。\n\n" +
                    "· 手机传的内容直接保存在这台电脑上，不经过云端。\n" +
                    "· 关闭手机填写或退出工作台后，手机上的链接立即失效。\n" +
                    "· 开启期间，拿到二维码和口令的人可以修改你的内容，请不要发给不信任的人。\n\n" +
                    "如果 Windows 防火墙第一次弹窗，请勾选“专用网络”并允许访问。\n\n要现在开启吗？";
            }
            else
            {
                text = "关闭后，手机上的页面会立刻断开，之前的口令、二维码和手机链接都会失效。\n\n要关闭手机填写吗？";
            }
            string caption = enabling ? "开启手机填写" : "关闭手机填写";
            return MessageBox.Show(this, text, caption, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) == DialogResult.OK;
        }

        private async Task TogglePhoneShareAsync()
        {
            if (_closing || _busy || _stopping || _starting || !_ready) return;
            bool enabling = !_phoneShareEnabled;
            if (!ConfirmPhoneShare(enabling)) return;

            _ready = false;
            SetBusy(true);
            SetStatus(enabling ? "正在开启手机填写…" : "正在关闭手机填写…",
                enabling ? "正在重启本地编辑台。开启后会打开二维码页，显示临时口令。" : "正在收回临时访问，几秒钟就好。",
                Hex("#B79568"));
            StopServerBestEffort();
            if (_closing || IsDisposed) return;

            Exception failure = null;
            try
            {
                if (enabling)
                {
                    _phoneCode = GeneratePhoneCode();
                    _phoneSecret = GeneratePhoneSecret();
                }
                else
                {
                    _phoneCode = "";
                    _phoneSecret = "";
                }
                _phoneShareEnabled = enabling;

                int editorPort;
                int sitePort;
                PickPorts(out editorPort, out sitePort);
                _editorUrl = "http://127.0.0.1:" + editorPort + "/";
                _siteUrl = "http://127.0.0.1:" + sitePort + "/";
                _phoneShareUrl = _editorUrl + "phone-share";
                StartServer(editorPort, sitePort);
                await WaitForHttpAsync(_editorUrl + "api/state", 90000);
                if (_closing) return;
                await WaitForHttpAsync(_siteUrl, 45000);
                if (_closing) return;

                _ready = true;
                SetBusy(false);
                WriteState(true, _editorUrl, _siteUrl, "");
                AppendLog("[启动器] 手机填写已" + (enabling ? "开启" : "关闭") + "。");
                if (enabling)
                {
                    SetStatus("手机填写已开启 · 同一个 WiFi 可以填写", "临时口令 " + _phoneCode + " · 用完请点右侧“关闭手机填写”，或在电脑上退出工作台。", Hex(OkGreen));
                    if (!_noBrowser) OpenBrowser(_phoneShareUrl, "");
                }
                else
                {
                    SetStatus("已就绪 · 只在这台电脑上运行", "手机填写已关闭，之前的口令、二维码和手机链接都已失效。", Hex(OkGreen));
                    if (!_noBrowser) OpenBrowser(_editorUrl, "");
                }
            }
            catch (Exception error)
            {
                failure = error;
                Program.BootLog("切换手机填写失败：" + error);
                AppendLog("[启动器错误] 切换手机填写失败：" + error);
                if (_closing || IsDisposed) return;
                string action = enabling ? "开启" : "关闭";
                _phoneShareEnabled = false;
                _phoneCode = "";
                _phoneSecret = "";
                _ready = false;
                SetStatus("手机填写没有" + action + "成功", "正在恢复为普通本机模式，已保存的内容不会丢失。", Hex(ErrRed));
                WriteState(false, _editorUrl ?? "", _siteUrl ?? "", error.Message);
                try { StopServerBestEffort(); } catch { }
            }

            if (failure != null)
            {
                if (_closing || IsDisposed) return;
                await StartAllAsync();
                if (!_closing && !IsDisposed)
                {
                    string action = enabling ? "开启" : "关闭";
                    ShowErrorDetail("手机填写没有" + action + "成功", failure.Message);
                }
            }
            if (!_closing && !IsDisposed)
            {
                SetBusy(false);
                UpdateButtons();
            }
        }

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
            if (_phoneShareEnabled)
            {
                SetStatus("手机填写已开启 · 同一个 WiFi 可以填写", "预览窗口会在浏览器里打开。用完请关闭手机填写，或在电脑上退出工作台。", Hex(OkGreen));
            }
            else
            {
                SetStatus("已就绪 · 只在这台电脑上运行", "预览窗口会在浏览器里打开。", Hex(OkGreen));
            }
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
