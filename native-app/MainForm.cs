using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace MeridianSystem
{
    internal sealed class MainForm : Form
    {
        private readonly AppSettings _settings;
        private readonly bool _wallpaperEngineMode;
        private readonly TelemetryCollector _collector;
        private readonly WebView2 _webView;
        private readonly NotifyIcon _trayIcon;
        private readonly ContextMenuStrip _trayMenu;
        private readonly System.Windows.Forms.Timer _sampleTimer;
        private readonly System.Windows.Forms.Timer _occlusionTimer;

        private bool _webReady;
        private bool _isAttachedWallpaper;
        private bool _isPausedByOcclusion;
        private bool _isClosing;
        private bool _samplingBusy;

        public MainForm(AppSettings settings, bool wallpaperEngineMode)
        {
            _settings = settings;
            _wallpaperEngineMode = wallpaperEngineMode;
            _collector = new TelemetryCollector();

            Text = "MERIDIAN // SYSTEM";
            AutoScaleMode = AutoScaleMode.None;
            BackColor = _settings.Theme == "light" ? Color.FromArgb(239, 241, 245) : Color.FromArgb(9, 11, 13);
            MinimumSize = new Size(420, 260);
            StartPosition = FormStartPosition.Manual;
            Icon = CreateMeridianIcon();

            _webView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = BackColor
            };
            Controls.Add(_webView);

            _trayMenu = new ContextMenuStrip();
            _trayIcon = new NotifyIcon
            {
                Text = "MERIDIAN // SYSTEM 电脑状态仪表盘",
                Icon = Icon,
                ContextMenuStrip = _trayMenu,
                Visible = !_wallpaperEngineMode
            };
            _trayIcon.DoubleClick += (s, e) => CycleQuickWindow();
            RebuildTrayMenu();

            _sampleTimer = new System.Windows.Forms.Timer { Interval = 500 };
            _sampleTimer.Tick += SampleTimer_Tick;

            _occlusionTimer = new System.Windows.Forms.Timer { Interval = 1200 };
            _occlusionTimer.Tick += OcclusionTimer_Tick;

            SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;

            Load += MainForm_Load;
            ResizeEnd += (s, e) => SaveWindowGeometryIfNormal();
            Move += (s, e) => SaveWindowGeometryIfNormal();
            FormClosing += MainForm_FormClosing;
        }

        private async void MainForm_Load(object sender, EventArgs e)
        {
            ApplyDisplayMode();
            await InitializeWebViewAsync();
        }

        private async Task InitializeWebViewAsync()
        {
            try
            {
                string userData = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "MeridianSystem", "WebView2");
                Directory.CreateDirectory(userData);

                var opts = new CoreWebView2EnvironmentOptions("--disable-background-timer-throttling --autoplay-policy=no-user-gesture-required");
                var env = await CoreWebView2Environment.CreateAsync(null, userData, opts);
                await _webView.EnsureCoreWebView2Async(env);

                var core = _webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsBuiltInErrorPageEnabled = false;

                string uiDir = ResolveUiDirectory();
                core.SetVirtualHostNameToFolderMapping(
                    "meridian.local", uiDir, CoreWebView2HostResourceAccessKind.Allow);

                core.WebMessageReceived += Core_WebMessageReceived;
                core.NavigationCompleted += (s, args) =>
                {
                    _webReady = true;
                    PushConfigToWeb();
                    TriggerSingleSample();
                    _sampleTimer.Start();
                    _occlusionTimer.Start();
                };

                core.Navigate("https://meridian.local/index.html?host=native");
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "初始化 WebView2 渲染引擎失败：\n" + ex.Message + "\n\n请确认系统已安装 Microsoft Edge WebView2 Runtime。",
                    "MERIDIAN // SYSTEM",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
        }

        private static string ResolveUiDirectory()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] candidates = {
                Path.Combine(baseDir, "ui"),
                Path.Combine(baseDir, "wallpaper"),
                Path.GetFullPath(Path.Combine(baseDir, "..", "wallpaper"))
            };
            foreach (var c in candidates)
            {
                if (File.Exists(Path.Combine(c, "index.html"))) return c;
            }
            return baseDir;
        }

        private void Core_WebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string msg = e.TryGetWebMessageAsString();
                if (string.IsNullOrEmpty(msg)) return;
                if (msg.StartsWith("sync:"))
                {
                    _settings.ApplyFromUiSyncJson(msg.Substring(5));
                    ApplyThemeBackground();
                    RebuildTrayMenu();
                }
                else if (msg == "toggle-fullscreen")
                {
                    _settings.DisplayMode = _settings.DisplayMode == "fullscreen" ? "window" : "fullscreen";
                    _settings.Save();
                    ApplyDisplayMode();
                    RebuildTrayMenu();
                }
                else if (msg == "exit-fullscreen" && _settings.DisplayMode == "fullscreen")
                {
                    _settings.DisplayMode = "window";
                    _settings.Save();
                    ApplyDisplayMode();
                    RebuildTrayMenu();
                }
            }
            catch { }
        }

        private void OpenWebSettingsDrawer()
        {
            if (_settings.DisplayMode == "wallpaper")
            {
                // Temporarily bring up window if currently embedded behind desktop icons so user can click controls smoothly
                _settings.DisplayMode = "window";
                _settings.Save();
                ApplyDisplayMode();
                RebuildTrayMenu();
            }
            else
            {
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                Activate();
            }
            if (_webReady && _webView.CoreWebView2 != null)
            {
                try { _webView.CoreWebView2.PostWebMessageAsJson("{\"type\":\"open-settings\"}"); } catch { }
            }
        }

        private void PushConfigToWeb()
        {
            if (!_webReady || _webView.CoreWebView2 == null) return;
            try
            {
                _webView.CoreWebView2.PostWebMessageAsJson(_settings.ToConfigMessageJson());
            }
            catch { }
        }

        private void PushPauseToWeb(bool pause)
        {
            if (!_webReady || _webView.CoreWebView2 == null) return;
            try
            {
                _webView.CoreWebView2.PostWebMessageAsJson(pause ? "{\"type\":\"pause\",\"value\":true}" : "{\"type\":\"pause\",\"value\":false}");
            }
            catch { }
        }

        private void SampleTimer_Tick(object sender, EventArgs e)
        {
            if (_isPausedByOcclusion || !_webReady || _samplingBusy) return;
            TriggerSingleSample();
        }

        private void TriggerSingleSample()
        {
            if (_samplingBusy || _isClosing) return;
            _samplingBusy = true;
            string screenDevice = GetTargetScreen().DeviceName;
            Task.Run(() =>
            {
                try
                {
                    string json = _collector.CollectJson(screenDevice);
                    if (_isClosing) return;
                    BeginInvoke((Action)(() =>
                    {
                        try
                        {
                            if (_webReady && _webView.CoreWebView2 != null && !_isClosing)
                            {
                                _webView.CoreWebView2.PostWebMessageAsJson("{\"type\":\"telemetry\",\"data\":" + json + "}");
                            }
                        }
                        catch { }
                        finally { _samplingBusy = false; }
                    }));
                }
                catch
                {
                    _samplingBusy = false;
                }
            });
        }

        private void OcclusionTimer_Tick(object sender, EventArgs e)
        {
            if (_wallpaperEngineMode || _settings.DisplayMode != "wallpaper")
            {
                if (_isPausedByOcclusion)
                {
                    _isPausedByOcclusion = false;
                    PushPauseToWeb(false);
                }
                return;
            }
            bool covered = WallpaperHost.IsCoveredByFullscreenApp(Handle, GetTargetScreen());
            if (covered != _isPausedByOcclusion)
            {
                _isPausedByOcclusion = covered;
                PushPauseToWeb(covered);
            }
        }

        private Screen GetTargetScreen()
        {
            var screens = Screen.AllScreens;
            if (screens == null || screens.Length == 0) return Screen.PrimaryScreen;
            if (_settings.MonitorIndex >= 0 && _settings.MonitorIndex < screens.Length)
                return screens[_settings.MonitorIndex];
            return Screen.PrimaryScreen;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyThemeBackground();
        }

        private void ApplyThemeBackground()
        {
            bool isLight = _settings.Theme == "light";
            Color bg = isLight ? Color.FromArgb(239, 241, 245) : Color.FromArgb(9, 11, 13);
            if (_settings.Theme == "cyan") bg = Color.FromArgb(8, 11, 14);
            else if (_settings.Theme == "emerald") bg = Color.FromArgb(8, 12, 10);
            else if (_settings.Theme == "titanium") bg = Color.FromArgb(10, 11, 13);
            else if (_settings.Theme == "crimson") bg = Color.FromArgb(11, 9, 10);

            if (!string.IsNullOrEmpty(_settings.CustomBg) && _settings.CustomBg.Length == 7 && _settings.CustomBg[0] == '#')
            {
                try { bg = ColorTranslator.FromHtml(_settings.CustomBg); } catch { }
            }
            Color ink = isLight ? Color.FromArgb(22, 28, 35) : Color.FromArgb(245, 244, 239);
            Color border = isLight ? Color.FromArgb(188, 197, 205) : Color.FromArgb(52, 57, 61);
            BackColor = bg;
            _webView.DefaultBackgroundColor = bg;
            if (IsHandleCreated)
            {
                WallpaperHost.ApplyTitleBarTheme(Handle, bg, ink, border, !isLight);
            }
        }

        private void ApplyDisplayMode()
        {
            ApplyThemeBackground();
            Screen screen = GetTargetScreen();

            if (_wallpaperEngineMode)
            {
                if (_isAttachedWallpaper) { WallpaperHost.DetachFromWallpaper(this); _isAttachedWallpaper = false; }
                FormBorderStyle = FormBorderStyle.None;
                ShowInTaskbar = false;
                TopMost = false;
                Bounds = screen.Bounds;
                return;
            }

            if (_settings.DisplayMode == "wallpaper")
            {
                WindowState = FormWindowState.Normal;
                _isAttachedWallpaper = WallpaperHost.AttachAsWallpaper(this, screen);
                if (!_isAttachedWallpaper)
                {
                    FormBorderStyle = FormBorderStyle.None;
                    ShowInTaskbar = false;
                    Bounds = screen.Bounds;
                }
                Show();
                return;
            }

            if (_isAttachedWallpaper)
            {
                WallpaperHost.DetachFromWallpaper(this);
                _isAttachedWallpaper = false;
            }

            if (_settings.DisplayMode == "fullscreen")
            {
                FormBorderStyle = FormBorderStyle.None;
                ShowInTaskbar = true;
                TopMost = _settings.TopMost;
                WindowState = FormWindowState.Normal;
                Bounds = screen.Bounds;
                Show();
                Activate();
            }
            else
            {
                FormBorderStyle = FormBorderStyle.Sizable;
                ShowInTaskbar = true;
                TopMost = _settings.TopMost;
                WindowState = FormWindowState.Normal;
                int w = Math.Max(480, Math.Min(_settings.WindowW, screen.WorkingArea.Width));
                int h = Math.Max(300, Math.Min(_settings.WindowH, screen.WorkingArea.Height));
                int x = _settings.WindowX >= 0 ? _settings.WindowX : screen.WorkingArea.Left + (screen.WorkingArea.Width - w) / 2;
                int y = _settings.WindowY >= 0 ? _settings.WindowY : screen.WorkingArea.Top + (screen.WorkingArea.Height - h) / 2;
                // Keep window inside visible virtual screen even after monitor unplug/replug
                if (!SystemInformation.VirtualScreen.IntersectsWith(new Rectangle(x, y, w, h)))
                {
                    x = screen.WorkingArea.Left + (screen.WorkingArea.Width - w) / 2;
                    y = screen.WorkingArea.Top + (screen.WorkingArea.Height - h) / 2;
                }
                Bounds = new Rectangle(x, y, w, h);
                Show();
                Activate();
            }
        }

        private void SaveWindowGeometryIfNormal()
        {
            if (_wallpaperEngineMode || _settings.DisplayMode != "window" || WindowState != FormWindowState.Normal) return;
            if (Width < 300 || Height < 200) return;
            _settings.WindowX = Left;
            _settings.WindowY = Top;
            _settings.WindowW = Width;
            _settings.WindowH = Height;
            _settings.Save();
        }

        private void OnDisplaySettingsChanged(object sender, EventArgs e)
        {
            if (IsDisposed || !IsHandleCreated) return;
            BeginInvoke((Action)(() =>
            {
                // Automatically adapt when user plugs/unplugs or rotates monitors of different aspect ratios
                if (_settings.MonitorIndex >= Screen.AllScreens.Length)
                    _settings.MonitorIndex = 0;
                ApplyDisplayMode();
                RebuildTrayMenu();
            }));
        }

        private void CycleQuickWindow()
        {
            if (_settings.DisplayMode == "wallpaper")
            {
                _settings.DisplayMode = "window";
            }
            else if (WindowState == FormWindowState.Minimized)
            {
                WindowState = FormWindowState.Normal;
                Activate();
                return;
            }
            else
            {
                Activate();
                return;
            }
            _settings.Save();
            ApplyDisplayMode();
            RebuildTrayMenu();
        }

        private string Tr(string key)
        {
            string lang = _settings.ResolvedSettingsLang();
            bool zhCN = lang == "zh-CN";
            bool zhTW = lang == "zh-TW";
            bool ja = lang == "ja";
            bool ko = lang == "ko";
            switch (key)
            {
                case "openSettings": return zhCN ? "打开设置中心（排序 / 样式 / 配色 / 语言）..." : zhTW ? "開啟設定中心（排序 / 樣式 / 配色 / 語言）..." : ja ? "設定を開く（配置・スタイル・配色・言語）..." : ko ? "설정 열기 (정렬 / 스타일 / 색상 / 언어)..." : "Open Settings (Order / Style / Color / Language)...";
                case "displayMode": return zhCN ? "显示形态" : zhTW ? "顯示型態" : ja ? "表示モード" : ko ? "표시 모드" : "Display Mode";
                case "modeWallpaper": return zhCN ? "设为桌面动态壁纸（嵌入图标下方）" : zhTW ? "設為桌面動態桌布（嵌入圖示下方）" : ja ? "デスクトップ壁紙として表示" : ko ? "바탕화면 라이브 배경으로 설정" : "Set as Desktop Live Wallpaper";
                case "modeFullscreen": return zhCN ? "全屏仪表模式（主屏 / 副屏）" : zhTW ? "全螢幕儀表模式（主螢幕 / 副螢幕）" : ja ? "フルスクリーン計器モード" : ko ? "전체 화면 계기판 모드" : "Fullscreen Monitor Mode";
                case "modeWindow": return zhCN ? "独立可缩放窗口（任意比例拖动）" : zhTW ? "獨立可縮放視窗（任意比例拖曳）" : ja ? "独立リサイズ可能ウィンドウ" : ko ? "독립 크기 조절 창" : "Resizable Window";
                case "monitor": return zhCN ? "目标显示器" : zhTW ? "目標顯示器" : ja ? "表示ディスプレイ" : ko ? "대상 모니터" : "Target Display";
                case "primary": return zhCN ? "主屏" : zhTW ? "主螢幕" : ja ? "メイン" : ko ? "주 모니터" : "Primary";
                case "secondary": return zhCN ? "副屏" : zhTW ? "副螢幕" : ja ? "サブ" : ko ? "보조" : "Secondary";
                case "stage": return zhCN ? "主显示视图" : zhTW ? "主顯示檢視" : ja ? "メインシーン" : ko ? "메인 뷰" : "Main View";
                case "st_overview": return zhCN ? "自定义总览界面（默认）" : zhTW ? "自訂總覽介面（預設）" : ja ? "カスタム概要（標準）" : ko ? "사용자 지정 개요 (기본)" : "Custom Overview (Default)";
                case "st_cycle": return zhCN ? "按顺序巡航原版 3D 场景" : zhTW ? "依順序巡航原版 3D 場景" : ja ? "指定順 3D シーン巡回" : ko ? "지정 순서 3D 장면 순환" : "Ordered 3D Scene Cycle";
                case "st_auto": return zhCN ? "纯高负载自适应" : zhTW ? "僅高負載自動切換" : ja ? "高負荷自動切替" : ko ? "고부하 자동 전환" : "High-Load Adaptive";
                case "st_gpu": return zhCN ? "锁定 · 3D GPU 显卡特写" : zhTW ? "鎖定 · 3D GPU 顯示卡" : ja ? "固定 · 3D GPU" : ko ? "고정 · 3D GPU" : "Lock · 3D GPU";
                case "st_cpu": return zhCN ? "锁定 · 3D CPU 芯片矩阵" : zhTW ? "鎖定 · 3D CPU 晶片矩陣" : ja ? "固定 · 3D CPU" : ko ? "고정 · 3D CPU" : "Lock · 3D CPU";
                case "st_ram": return zhCN ? "锁定 · 3D RAM 内存堆栈" : zhTW ? "鎖定 · 3D RAM 記憶體堆疊" : ja ? "固定 · 3D RAM" : ko ? "고정 · 3D RAM" : "Lock · 3D RAM";
                case "st_tunnel": return zhCN ? "锁定 · 量子星流隧道时钟" : zhTW ? "鎖定 · 量子星流隧道時鐘" : ja ? "固定 · クォンタム星流トンネル" : ko ? "고정 · 퀀텀 워프 터널" : "Lock · Quantum Warp Tunnel";
                case "st_pulse": return zhCN ? "锁定 · 3D 立体丝带波形" : zhTW ? "鎖定 · 3D 立體絲帶波形" : ja ? "固定 · 3D パルスリボン波形" : ko ? "고정 · 3D 펄스 리본 파형" : "Lock · 3D Pulse Ribbon";
                case "st_align": return zhCN ? "锁定 · 同心准星校准环" : zhTW ? "鎖定 · 同心準星校準環" : ja ? "固定 · 同心レティクルリング" : ko ? "고정 · 동심 조준 링" : "Lock · Concentric Align Rings";
                case "st_both": return zhCN ? "锁定 · CPU+GPU 联合双核" : zhTW ? "鎖定 · CPU+GPU 聯合雙核" : ja ? "固定 · CPU+GPU 統合" : ko ? "고정 · CPU+GPU 통합" : "Lock · Combined CPU+GPU";
                case "st_stand": return zhCN ? "锁定 · 96 线类圆形时钟" : zhTW ? "鎖定 · 96 線類圓形時鐘" : ja ? "固定 · 96線時計" : ko ? "고정 · 96선 원형 시계" : "Lock · 96-Blade Clock";
                case "st_game": return zhCN ? "锁定 · 原版 4 秒负载曲线" : zhTW ? "鎖定 · 原版 4 秒負載曲線" : ja ? "固定 · 4秒波形" : ko ? "고정 · 4초 파형" : "Lock · 4s Load Trace";
                case "theme": return zhCN ? "配色方案" : zhTW ? "配色方案" : ja ? "カラーテーマ" : ko ? "색상 테마" : "Color Theme";
                case "fps": return zhCN ? "渲染帧率" : zhTW ? "更新率上限" : ja ? "フレームレート" : ko ? "프레임 제한" : "FPS Cap";
                case "topmost": return zhCN ? "窗口置顶" : zhTW ? "視窗置頂" : ja ? "常に最前面" : ko ? "항상 위" : "Always on Top";
                case "autostart": return zhCN ? "开机自动启动" : zhTW ? "開機自動啟動" : ja ? "Windows 起動時に実行" : ko ? "시작 시 자동 실행" : "Start with Windows";
                case "exit": return zhCN ? "退出程序" : zhTW ? "結束程式" : ja ? "終了" : ko ? "종료" : "Exit";
                default: return key;
            }
        }

        private void RebuildTrayMenu()
        {
            _trayMenu.Items.Clear();

            var header = new ToolStripMenuItem("MERIDIAN // SYSTEM") { Enabled = false };
            _trayMenu.Items.Add(header);

            var openSettingsItem = new ToolStripMenuItem(Tr("openSettings"));
            openSettingsItem.Click += (s, e) => OpenWebSettingsDrawer();
            _trayMenu.Items.Add(openSettingsItem);
            _trayMenu.Items.Add(new ToolStripSeparator());

            var modeMenu = new ToolStripMenuItem(Tr("displayMode"));
            AddRadioItem(modeMenu, Tr("modeWallpaper"), _settings.DisplayMode == "wallpaper", () =>
            {
                _settings.DisplayMode = "wallpaper"; _settings.Save(); ApplyDisplayMode(); RebuildTrayMenu();
            });
            AddRadioItem(modeMenu, Tr("modeFullscreen"), _settings.DisplayMode == "fullscreen", () =>
            {
                _settings.DisplayMode = "fullscreen"; _settings.Save(); ApplyDisplayMode(); RebuildTrayMenu();
            });
            AddRadioItem(modeMenu, Tr("modeWindow"), _settings.DisplayMode == "window", () =>
            {
                _settings.DisplayMode = "window"; _settings.Save(); ApplyDisplayMode(); RebuildTrayMenu();
            });
            _trayMenu.Items.Add(modeMenu);

            var monMenu = new ToolStripMenuItem(Tr("monitor"));
            var screens = Screen.AllScreens;
            for (int i = 0; i < screens.Length; i++)
            {
                int idx = i;
                var b = screens[i].Bounds;
                string tag = screens[i].Primary ? Tr("primary") : Tr("secondary");
                string label = string.Format("Display {0} ({1} · {2}×{3})", i + 1, tag, b.Width, b.Height);
                AddRadioItem(monMenu, label, _settings.MonitorIndex == idx, () =>
                {
                    _settings.MonitorIndex = idx;
                    _settings.Save();
                    ApplyDisplayMode();
                    RebuildTrayMenu();
                });
            }
            _trayMenu.Items.Add(monMenu);

            var stageMenu = new ToolStripMenuItem(Tr("stage"));
            foreach (var key in new[] { "overview", "cycle", "auto", "gpu", "cpu", "ram", "tunnel", "pulse", "align", "both", "stand", "game" })
            {
                string k = key;
                AddRadioItem(stageMenu, Tr("st_" + k), _settings.StageMode == k, () =>
                {
                    _settings.StageMode = k; _settings.Save(); PushConfigToWeb(); RebuildTrayMenu();
                });
            }
            _trayMenu.Items.Add(stageMenu);

            var themeMenu = new ToolStripMenuItem(Tr("theme"));
            var themeSpecs = new[] {
                new[] { "dark",     "MERIDIAN Amber (Dark)" },
                new[] { "light",    "Horizon Light" },
                new[] { "cyan",     "Avionics Cyan" },
                new[] { "emerald",  "Oscilloscope Green" },
                new[] { "titanium", "Titanium Mono" },
                new[] { "crimson",  "Instrument Crimson" }
            };
            foreach (var ts in themeSpecs)
            {
                string tk = ts[0];
                AddRadioItem(themeMenu, ts[1], _settings.Theme == tk && string.IsNullOrEmpty(_settings.CustomAccent), () =>
                {
                    _settings.Theme = tk; _settings.CustomAccent = ""; _settings.CustomBg = "";
                    _settings.Save(); ApplyThemeBackground(); PushConfigToWeb(); RebuildTrayMenu();
                });
            }
            _trayMenu.Items.Add(themeMenu);

            var fpsMenu = new ToolStripMenuItem(Tr("fps"));
            foreach (int fps in new[] { 60, 30, 24 })
            {
                int val = fps;
                AddRadioItem(fpsMenu, fps + " FPS", _settings.FpsCap == val, () =>
                {
                    _settings.FpsCap = val; _settings.Save(); PushConfigToWeb(); RebuildTrayMenu();
                });
            }
            _trayMenu.Items.Add(fpsMenu);

            _trayMenu.Items.Add(new ToolStripSeparator());

            var topItem = new ToolStripMenuItem(Tr("topmost")) { Checked = _settings.TopMost, Enabled = _settings.DisplayMode != "wallpaper" };
            topItem.Click += (s, e) =>
            {
                _settings.TopMost = !_settings.TopMost;
                _settings.Save();
                TopMost = _settings.TopMost;
                RebuildTrayMenu();
            };
            _trayMenu.Items.Add(topItem);

            bool autoStart = AppSettings.IsAutoStartEnabled();
            var startItem = new ToolStripMenuItem(Tr("autostart")) { Checked = autoStart };
            startItem.Click += (s, e) =>
            {
                AppSettings.SetAutoStart(!autoStart, Application.ExecutablePath);
                RebuildTrayMenu();
            };
            _trayMenu.Items.Add(startItem);

            _trayMenu.Items.Add(new ToolStripSeparator());
            var exitItem = new ToolStripMenuItem(Tr("exit"));
            exitItem.Click += (s, e) => { _isClosing = true; Close(); };
            _trayMenu.Items.Add(exitItem);
        }

        private static void AddRadioItem(ToolStripMenuItem parent, string text, bool checkedState, Action onClick)
        {
            var item = new ToolStripMenuItem(text) { Checked = checkedState };
            item.Click += (s, e) => onClick();
            parent.DropDownItems.Add(item);
        }

        private static string DescribeAspect(int w, int h)
        {
            double r = (double)w / Math.Max(1, h);
            if (r >= 2.8) return "超宽条形屏";
            if (r >= 2.15) return "超宽 21:9";
            if (r >= 1.65) return "宽屏 16:9";
            if (r >= 1.45) return "宽屏 16:10";
            if (r >= 1.07) return "近方屏 4:3";
            return "竖屏";
        }

        private static Icon CreateMeridianIcon()
        {
            using (var bmp = new Bitmap(64, 64))
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.Clear(Color.FromArgb(9, 11, 13));
                using (var pen = new Pen(Color.FromArgb(255, 97, 45), 5.2f))
                {
                    pen.LineJoin = LineJoin.Miter;
                    g.DrawLines(pen, new[] { new PointF(8, 46), new PointF(25, 18), new PointF(34, 31) });
                    g.DrawLines(pen, new[] { new PointF(30, 46), new PointF(47, 18), new PointF(56, 31) });
                }
                return Icon.FromHandle(bmp.GetHicon());
            }
        }

        private void MainForm_FormClosing(object sender, FormClosingEventArgs e)
        {
            _isClosing = true;
            SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged;
            _sampleTimer.Stop();
            _occlusionTimer.Stop();
            if (_isAttachedWallpaper)
            {
                try { WallpaperHost.DetachFromWallpaper(this); } catch { }
            }
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _collector.Dispose();
        }
    }
}
