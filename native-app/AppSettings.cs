using System;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace MeridianSystem
{
    internal sealed class AppSettings
    {
        public string DisplayMode = "window";     // wallpaper | fullscreen | window
        public int MonitorIndex = 0;              // 0 = primary, 1+ = secondary displays
        public string Theme = "dark";             // dark | light | cyan | emerald | titanium | crimson
        public string CustomAccent = "";
        public string CustomBg = "";
        public string Layout = "auto";            // auto | full | classic
        public string StageMode = "overview";     // overview | cycle | auto | game | gpu | cpu | ram | both | stand
        public int CycleSec = 35;
        public int AlertThreshold = 85;
        public int FpsCap = 60;
        public string NetUnit = "bits";           // bits | bytes
        public string SettingsLang = "auto";      // auto | en | zh-CN | zh-TW | ja | ko | de | fr | es | ru | pt
        public string UiLang = "en";              // default English for authentic avionics HUD
        public bool TopMost = false;
        public bool ReducedMotion = false;
        public int WindowX = -1;
        public int WindowY = -1;
        public int WindowW = 1360;
        public int WindowH = 765;

        // Raw JSON object synced from the frontend settings drawer (widgets, cycleOrder, custom colors, etc.)
        public string UiConfigJson = "";

        private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunValueName = "MeridianSystemMonitor";

        public static string SettingsPath
        {
            get { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "settings.json"); }
        }

        public static string UiConfigPath
        {
            get { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ui-config.json"); }
        }

        public static AppSettings Load()
        {
            var s = new AppSettings();
            try
            {
                if (File.Exists(SettingsPath))
                {
                    string txt = File.ReadAllText(SettingsPath, Encoding.UTF8);
                    s.DisplayMode = ReadStr(txt, "displayMode", s.DisplayMode);
                    s.MonitorIndex = ReadInt(txt, "monitorIndex", s.MonitorIndex);
                    s.Theme = ReadStr(txt, "theme", s.Theme);
                    s.CustomAccent = ReadStr(txt, "customAccent", s.CustomAccent);
                    s.CustomBg = ReadStr(txt, "customBg", s.CustomBg);
                    s.Layout = ReadStr(txt, "layout", s.Layout);
                    s.StageMode = ReadStr(txt, "stageMode", s.StageMode);
                    s.CycleSec = ReadInt(txt, "cycleSec", s.CycleSec);
                    s.AlertThreshold = ReadInt(txt, "alertThreshold", s.AlertThreshold);
                    s.FpsCap = ReadInt(txt, "fpsCap", s.FpsCap);
                    s.NetUnit = ReadStr(txt, "netUnit", s.NetUnit);
                    s.SettingsLang = ReadStr(txt, "settingsLang", s.SettingsLang);
                    s.UiLang = ReadStr(txt, "uiLang", s.UiLang);
                    s.TopMost = ReadBool(txt, "topMost", s.TopMost);
                    s.ReducedMotion = ReadBool(txt, "reducedMotion", s.ReducedMotion);
                    s.WindowX = ReadInt(txt, "windowX", s.WindowX);
                    s.WindowY = ReadInt(txt, "windowY", s.WindowY);
                    s.WindowW = ReadInt(txt, "windowW", s.WindowW);
                    s.WindowH = ReadInt(txt, "windowH", s.WindowH);
                }
                if (File.Exists(UiConfigPath))
                {
                    s.UiConfigJson = File.ReadAllText(UiConfigPath, Encoding.UTF8).Trim();
                }
            }
            catch { }
            return s;
        }

        public void Save()
        {
            try
            {
                var sb = new StringBuilder();
                sb.AppendLine("{");
                sb.AppendFormat("  \"displayMode\": \"{0}\",\n", Esc(DisplayMode));
                sb.AppendFormat("  \"monitorIndex\": {0},\n", MonitorIndex);
                sb.AppendFormat("  \"theme\": \"{0}\",\n", Esc(Theme));
                sb.AppendFormat("  \"customAccent\": \"{0}\",\n", Esc(CustomAccent));
                sb.AppendFormat("  \"customBg\": \"{0}\",\n", Esc(CustomBg));
                sb.AppendFormat("  \"layout\": \"{0}\",\n", Esc(Layout));
                sb.AppendFormat("  \"stageMode\": \"{0}\",\n", Esc(StageMode));
                sb.AppendFormat("  \"cycleSec\": {0},\n", CycleSec);
                sb.AppendFormat("  \"alertThreshold\": {0},\n", AlertThreshold);
                sb.AppendFormat("  \"fpsCap\": {0},\n", FpsCap);
                sb.AppendFormat("  \"netUnit\": \"{0}\",\n", Esc(NetUnit));
                sb.AppendFormat("  \"settingsLang\": \"{0}\",\n", Esc(SettingsLang));
                sb.AppendFormat("  \"uiLang\": \"{0}\",\n", Esc(UiLang));
                sb.AppendFormat("  \"topMost\": {0},\n", TopMost ? "true" : "false");
                sb.AppendFormat("  \"reducedMotion\": {0},\n", ReducedMotion ? "true" : "false");
                sb.AppendFormat("  \"windowX\": {0},\n", WindowX);
                sb.AppendFormat("  \"windowY\": {0},\n", WindowY);
                sb.AppendFormat("  \"windowW\": {0},\n", WindowW);
                sb.AppendFormat("  \"windowH\": {0}\n", WindowH);
                sb.AppendLine("}");
                File.WriteAllText(SettingsPath, sb.ToString(), new UTF8Encoding(false));

                if (!string.IsNullOrWhiteSpace(UiConfigJson) && UiConfigJson.StartsWith("{"))
                {
                    File.WriteAllText(UiConfigPath, UiConfigJson, new UTF8Encoding(false));
                }
            }
            catch { }
        }

        public void ApplyFromUiSyncJson(string json)
        {
            if (string.IsNullOrWhiteSpace(json) || !json.StartsWith("{")) return;
            UiConfigJson = json;
            Theme = ReadStr(json, "theme", Theme);
            CustomAccent = ReadStr(json, "customAccent", CustomAccent);
            CustomBg = ReadStr(json, "customBg", CustomBg);
            Layout = ReadStr(json, "layout", Layout);
            StageMode = ReadStr(json, "stageMode", StageMode);
            CycleSec = ReadInt(json, "cycleSec", CycleSec);
            AlertThreshold = ReadInt(json, "alertThreshold", AlertThreshold);
            FpsCap = ReadInt(json, "fpsCap", FpsCap);
            NetUnit = ReadStr(json, "netUnit", NetUnit);
            SettingsLang = ReadStr(json, "settingsLang", SettingsLang);
            UiLang = ReadStr(json, "uiLang", UiLang);
            ReducedMotion = ReadBool(json, "reducedMotion", ReducedMotion);
            Save();
        }

        public string ToConfigMessageJson()
        {
            // Merge stored rich ui-config (widgets & cycleOrder) with current host overrides
            string widgetsPart = ExtractArrayField(UiConfigJson, "widgets");
            string cycleOrderPart = ExtractArrayField(UiConfigJson, "cycleOrder");

            var sb = new StringBuilder(512);
            sb.Append("{\"type\":\"config\"");
            sb.Append(",\"theme\":\"").Append(Esc(Theme)).Append('"');
            sb.Append(",\"customAccent\":\"").Append(Esc(CustomAccent)).Append('"');
            sb.Append(",\"customBg\":\"").Append(Esc(CustomBg)).Append('"');
            sb.Append(",\"layout\":\"").Append(Esc(Layout)).Append('"');
            sb.Append(",\"stageMode\":\"").Append(Esc(StageMode)).Append('"');
            sb.Append(",\"cycleSec\":").Append(CycleSec);
            sb.Append(",\"alertThreshold\":").Append(AlertThreshold);
            sb.Append(",\"fpsCap\":").Append(FpsCap);
            sb.Append(",\"netUnit\":\"").Append(Esc(NetUnit)).Append('"');
            sb.Append(",\"settingsLang\":\"").Append(Esc(SettingsLang)).Append('"');
            sb.Append(",\"uiLang\":\"").Append(Esc(UiLang)).Append('"');
            sb.Append(",\"systemLang\":\"").Append(Esc(CultureInfo.CurrentUICulture.Name)).Append('"');
            sb.Append(",\"reducedMotion\":").Append(ReducedMotion ? "true" : "false");
            if (!string.IsNullOrEmpty(cycleOrderPart)) sb.Append(",\"cycleOrder\":").Append(cycleOrderPart);
            if (!string.IsNullOrEmpty(widgetsPart)) sb.Append(",\"widgets\":").Append(widgetsPart);
            sb.Append('}');
            return sb.ToString();
        }

        private static string ExtractArrayField(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return null;
            string token = "\"" + key + "\":";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return null;
            int start = json.IndexOf('[', idx + token.Length);
            if (start < 0) return null;
            int depth = 0;
            bool inStr = false;
            for (int i = start; i < json.Length; i++)
            {
                char ch = json[i];
                if (ch == '"' && (i == 0 || json[i - 1] != '\\')) inStr = !inStr;
                if (inStr) continue;
                if (ch == '[') depth++;
                else if (ch == ']')
                {
                    depth--;
                    if (depth == 0) return json.Substring(start, i - start + 1);
                }
            }
            return null;
        }

        public string ResolvedSettingsLang()
        {
            string raw = string.IsNullOrWhiteSpace(SettingsLang) || SettingsLang == "auto"
                ? CultureInfo.CurrentUICulture.Name
                : SettingsLang;
            string low = (raw ?? "en").ToLowerInvariant().Replace('_', '-');
            if (low == "zh-tw" || low == "zh-hk" || low == "zh-mo" || low.Contains("hant")) return "zh-TW";
            if (low.StartsWith("zh")) return "zh-CN";
            if (low.StartsWith("ja")) return "ja";
            if (low.StartsWith("ko")) return "ko";
            if (low.StartsWith("de")) return "de";
            if (low.StartsWith("fr")) return "fr";
            if (low.StartsWith("es")) return "es";
            if (low.StartsWith("ru")) return "ru";
            if (low.StartsWith("pt")) return "pt";
            return "en";
        }

        public static bool IsAutoStartEnabled()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKeyPath, false))
                {
                    return key != null && key.GetValue(RunValueName) != null;
                }
            }
            catch { return false; }
        }

        public static void SetAutoStart(bool enable, string exePath)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKeyPath, true))
                {
                    if (key == null) return;
                    if (enable) key.SetValue(RunValueName, "\"" + exePath + "\"");
                    else key.DeleteValue(RunValueName, false);
                }
            }
            catch { }
        }

        private static string Esc(string s)
        {
            return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string ReadStr(string json, string key, string fallback)
        {
            var m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*\"([^\"]*)\"");
            return m.Success ? m.Groups[1].Value : fallback;
        }

        private static int ReadInt(string json, string key, int fallback)
        {
            var m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(-?\\d+)");
            int v;
            return m.Success && int.TryParse(m.Groups[1].Value, out v) ? v : fallback;
        }

        private static bool ReadBool(string json, string key, bool fallback)
        {
            var m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(true|false)");
            return m.Success ? m.Groups[1].Value == "true" : fallback;
        }
    }
}
