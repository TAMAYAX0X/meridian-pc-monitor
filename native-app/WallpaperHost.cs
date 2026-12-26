using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MeridianSystem
{
    /// <summary>
    /// Native Win32 integration: Per-Monitor DPI v2, WorkerW desktop wallpaper embedding,
    /// multi-monitor positioning across arbitrary aspect ratios, and fullscreen occlusion pause.
    /// </summary>
    internal static class WallpaperHost
    {
        private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern IntPtr GetShellWindow();

        [DllImport("user32.dll")]
        private static extern IntPtr GetDesktopWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder lpClassName, int nMaxCount);

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int X, Y; }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left, Top, Right, Bottom; }

        private const uint SWP_NOZORDER = 0x0004;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_FRAMECHANGED = 0x0020;
        private const uint SWP_SHOWWINDOW = 0x0040;

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

        /// <summary>
        /// Syncs the native Windows 10/11 titlebar, caption text, and border directly to the active theme palette.
        /// </summary>
        public static void ApplyTitleBarTheme(IntPtr hwnd, Color bg, Color ink, Color border, bool isDark)
        {
            if (hwnd == IntPtr.Zero) return;
            try
            {
                int dark = isDark ? 1 : 0;
                // DWMWA_USE_IMMERSIVE_DARK_MODE (Win11 / Win10 2004+ = 20, older Win10 = 19)
                if (DwmSetWindowAttribute(hwnd, 20, ref dark, sizeof(int)) != 0)
                    DwmSetWindowAttribute(hwnd, 19, ref dark, sizeof(int));

                // Win11 exact caption / text / border COLORREF (0x00BBGGRR)
                int captionRef = ColorTranslator.ToWin32(bg);
                int textRef = ColorTranslator.ToWin32(ink);
                int borderRef = ColorTranslator.ToWin32(border);
                DwmSetWindowAttribute(hwnd, 35, ref captionRef, sizeof(int)); // DWMWA_CAPTION_COLOR
                DwmSetWindowAttribute(hwnd, 36, ref textRef, sizeof(int));    // DWMWA_TEXT_COLOR
                DwmSetWindowAttribute(hwnd, 34, ref borderRef, sizeof(int));  // DWMWA_BORDER_COLOR
            }
            catch { }
        }

        public static void EnablePerMonitorDpiV2()
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (HANDLE)-4
                if (!SetProcessDpiAwarenessContext(new IntPtr(-4)))
                    SetProcessDPIAware();
            }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }
        }

        /// <summary>
        /// Spawns and locates the WorkerW layer behind Windows desktop icons (Win10 & Win11 24H2/26xxx).
        /// </summary>
        public static IntPtr FindDesktopWorkerW()
        {
            IntPtr progman = FindWindow("Progman", null);
            if (progman == IntPtr.Zero) return IntPtr.Zero;

            // Send 0x052C to Progman to ensure WorkerW exists behind desktop icons
            IntPtr result;
            SendMessageTimeout(progman, 0x052C, new IntPtr(0x0D), new IntPtr(0x01), 0x0000, 1000, out result);
            SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, 0x0000, 1000, out result);

            IntPtr workerw = IntPtr.Zero;
            // Classic Win10/Win11 layout: sibling WorkerW after SHELLDLL_DefView host
            EnumWindows((tophandle, _) =>
            {
                IntPtr shellView = FindWindowEx(tophandle, IntPtr.Zero, "SHELLDLL_DefView", null);
                if (shellView != IntPtr.Zero)
                {
                    workerw = FindWindowEx(IntPtr.Zero, tophandle, "WorkerW", null);
                }
                return true;
            }, IntPtr.Zero);

            // Windows 11 24H2+ / 26xxx raised-desktop fallback: WorkerW is a child of Progman
            if (workerw == IntPtr.Zero)
            {
                workerw = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
            }
            return workerw != IntPtr.Zero ? workerw : progman;
        }

        public static bool AttachAsWallpaper(Form form, Screen targetScreen)
        {
            IntPtr workerw = FindDesktopWorkerW();
            if (workerw == IntPtr.Zero) return false;

            form.FormBorderStyle = FormBorderStyle.None;
            form.ShowInTaskbar = false;
            form.TopMost = false;

            SetParent(form.Handle, workerw);

            var b = targetScreen.Bounds;
            var pt = new POINT { X = b.X, Y = b.Y };
            ScreenToClient(workerw, ref pt);

            SetWindowPos(form.Handle, IntPtr.Zero, pt.X, pt.Y, b.Width, b.Height,
                SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
            return true;
        }

        public static void DetachFromWallpaper(Form form)
        {
            SetParent(form.Handle, IntPtr.Zero);
        }

        /// <summary>
        /// Checks whether another fullscreen application is covering the target monitor
        /// so wallpaper rendering can automatically pause to save GPU/battery.
        /// </summary>
        public static bool IsCoveredByFullscreenApp(IntPtr selfHandle, Screen targetScreen)
        {
            try
            {
                IntPtr fg = GetForegroundWindow();
                if (fg == IntPtr.Zero || fg == selfHandle || fg == GetShellWindow() || fg == GetDesktopWindow())
                    return false;
                if (!IsWindowVisible(fg)) return false;

                var cls = new System.Text.StringBuilder(64);
                GetClassName(fg, cls, cls.Capacity);
                string c = cls.ToString();
                if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd")
                    return false;

                RECT r;
                if (!GetWindowRect(fg, out r)) return false;
                var b = targetScreen.Bounds;
                return r.Left <= b.Left + 4 && r.Top <= b.Top + 4 &&
                       r.Right >= b.Right - 4 && r.Bottom >= b.Bottom - 4;
            }
            catch { return false; }
        }
    }
}
