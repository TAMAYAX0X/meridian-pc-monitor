using System;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace MeridianSystem
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            WallpaperHost.EnablePerMonitorDpiV2();

            bool wallpaperEngineMode = args.Any(a =>
                a.Equals("--wallpaper-engine", StringComparison.OrdinalIgnoreCase) ||
                a.Equals("--we", StringComparison.OrdinalIgnoreCase));

            bool startAsWallpaper = args.Any(a =>
                a.Equals("--wallpaper", StringComparison.OrdinalIgnoreCase));

            bool startFullscreen = args.Any(a =>
                a.Equals("--fullscreen", StringComparison.OrdinalIgnoreCase));

            // Allow a separate instance when hosted inside Wallpaper Engine
            string mutexName = wallpaperEngineMode ? "MeridianSystem_WE_" + Guid.NewGuid().ToString("N") : "MeridianSystem_SingleInstance";
            bool createdNew;
            using (var mutex = new Mutex(true, mutexName, out createdNew))
            {
                if (!createdNew && !wallpaperEngineMode)
                {
                    MessageBox.Show("MERIDIAN // SYSTEM 已在后台运行，请在右下角系统托盘中查看。", "MERIDIAN // SYSTEM", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                var settings = AppSettings.Load();
                if (startAsWallpaper) settings.DisplayMode = "wallpaper";
                else if (startFullscreen) settings.DisplayMode = "fullscreen";

                Application.Run(new MainForm(settings, wallpaperEngineMode));
            }
        }
    }
}
