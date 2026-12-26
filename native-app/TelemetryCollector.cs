using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

namespace MeridianSystem
{
    /// <summary>
    /// Native Windows zero-dependency hardware telemetry collector.
    /// No Python, no admin privileges required, <0.2% CPU overhead.
    /// </summary>
    internal sealed class TelemetryCollector : IDisposable
    {
        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

        #region Win32 Interop (PDH, NtQuerySystemInformation, GlobalMemoryStatusEx, EnumDisplaySettings)

        private const uint PDH_FMT_DOUBLE = 0x00000200;
        private const uint PDH_MORE_DATA = 0x800007D2;

        [StructLayout(LayoutKind.Sequential)]
        private struct PDH_FMT_COUNTERVALUE
        {
            public uint CStatus;
            public double DoubleValue;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct PDH_FMT_COUNTERVALUE_ITEM
        {
            public IntPtr SzName;
            public PDH_FMT_COUNTERVALUE FmtValue;
        }

        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        private static extern uint PdhOpenQuery(string szDataSource, IntPtr dwUserData, out IntPtr phQuery);

        [DllImport("pdh.dll")]
        private static extern uint PdhCloseQuery(IntPtr hQuery);

        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        private static extern uint PdhAddEnglishCounter(IntPtr hQuery, string szFullCounterPath, IntPtr dwUserData, out IntPtr phCounter);

        [DllImport("pdh.dll")]
        private static extern uint PdhCollectQueryData(IntPtr hQuery);

        [DllImport("pdh.dll")]
        private static extern uint PdhGetFormattedCounterValue(IntPtr hCounter, uint dwFormat, out uint lpdwType, out PDH_FMT_COUNTERVALUE pValue);

        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        private static extern uint PdhGetFormattedCounterArray(IntPtr hCounter, uint dwFormat, ref uint lpdwBufferSize, ref uint lpdwItemCount, IntPtr itemBuffer);

        [StructLayout(LayoutKind.Sequential)]
        private struct SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION
        {
            public long IdleTime;
            public long KernelTime;
            public long UserTime;
            public long DpcTime;
            public long InterruptTime;
            public uint InterruptCount;
        }

        [DllImport("ntdll.dll")]
        private static extern int NtQuerySystemInformation(int infoClass, IntPtr info, int length, out int returnLength);

        [StructLayout(LayoutKind.Sequential)]
        private struct MEMORYSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

        [DllImport("kernel32.dll")]
        private static extern ulong GetTickCount64();

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct DEVMODE
        {
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string dmDeviceName;
            public short dmSpecVersion;
            public short dmDriverVersion;
            public short dmSize;
            public short dmDriverExtra;
            public int dmFields;
            public int dmPositionX;
            public int dmPositionY;
            public int dmDisplayOrientation;
            public int dmDisplayFixedOutput;
            public short dmColor;
            public short dmDuplex;
            public short dmYResolution;
            public short dmTTOption;
            public short dmCollate;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string dmFormName;
            public short dmLogPixels;
            public int dmBitsPerPel;
            public int dmPelsWidth;
            public int dmPelsHeight;
            public int dmDisplayFlags;
            public int dmDisplayFrequency;
            public int dmICMMethod;
            public int dmICMIntent;
            public int dmMediaType;
            public int dmDitherType;
            public int dmReserved1;
            public int dmReserved2;
            public int dmPanningWidth;
            public int dmPanningHeight;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool EnumDisplaySettings(string lpszDeviceName, int iModeNum, ref DEVMODE lpDevMode);

        [StructLayout(LayoutKind.Sequential)]
        private struct SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX_HEADER
        {
            public int Relationship;
            public int Size;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetLogicalProcessorInformationEx(int relationshipType, IntPtr buffer, ref uint returnedLength);

        #endregion

        private IntPtr _pdhQuery = IntPtr.Zero;
        private IntPtr _hGpuEng = IntPtr.Zero;
        private IntPtr _hGpuDed = IntPtr.Zero;
        private IntPtr _hGpuShr = IntPtr.Zero;
        private IntPtr _hCpuPerf = IntPtr.Zero;
        private IntPtr _hDiskRead = IntPtr.Zero;
        private IntPtr _hDiskWrite = IntPtr.Zero;
        private string _primaryLuid;
        private DateTime _lastPdhRefresh = DateTime.MinValue;

        private readonly int _logicalCores;
        private readonly int _physicalCores;
        private readonly double _cpuBaseMHz;
        private readonly double? _regVramTotalMB;
        private readonly string _gpuName;
        private readonly string _nvidiaSmiPath;

        private SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION[] _prevCpuTimes;
        private readonly Dictionary<string, long[]> _prevNetBytes = new Dictionary<string, long[]>();
        private DateTime _prevNetTime = DateTime.UtcNow;
        private string _activeIface = "NET";

        private DateTime _lastDiskScan = DateTime.MinValue;
        private string _cachedDisksJson = "[]";
        private DateTime _lastProcScan = DateTime.MinValue;
        private int _procCount;
        private int _threadCount;

        private DateTime _lastNvidiaTry = DateTime.MinValue;
        private double? _nvLoad, _nvPower, _nvTemp, _nvFan, _nvMemUsed, _nvMemTotal, _nvClock;

        private DateTime _lastLhmTry = DateTime.MinValue;
        private bool _lhmReachable = true;
        private double? _lhmCpuTemp, _lhmCpuPower, _lhmCpuFan, _lhmGpuTemp, _lhmGpuPower, _lhmGpuClock;

        public TelemetryCollector()
        {
            _logicalCores = Math.Max(1, Environment.ProcessorCount);
            _physicalCores = DetectPhysicalCores(_logicalCores);
            _cpuBaseMHz = DetectBaseCpuMHz();
            QueryPrimaryGpuFromRegistry(out _regVramTotalMB, out _gpuName);
            _nvidiaSmiPath = FindNvidiaSmi();

            _prevCpuTimes = QueryPerCoreTimes();
            SnapshotNetwork();
            InitPdhQuery();
        }

        private static int DetectPhysicalCores(int logical)
        {
            try
            {
                uint len = 0;
                GetLogicalProcessorInformationEx(0, IntPtr.Zero, ref len);
                if (len == 0) return Math.Max(1, logical / 2);
                IntPtr buf = Marshal.AllocHGlobal((int)len);
                try
                {
                    if (!GetLogicalProcessorInformationEx(0, buf, ref len))
                        return Math.Max(1, logical / 2);
                    int count = 0;
                    int offset = 0;
                    while (offset < (int)len)
                    {
                        var hdr = (SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX_HEADER)Marshal.PtrToStructure(
                            IntPtr.Add(buf, offset), typeof(SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX_HEADER));
                        if (hdr.Size <= 0) break;
                        if (hdr.Relationship == 0) count++;
                        offset += hdr.Size;
                    }
                    return count > 0 ? count : Math.Max(1, logical / 2);
                }
                finally { Marshal.FreeHGlobal(buf); }
            }
            catch { return Math.Max(1, logical / 2); }
        }

        private static double DetectBaseCpuMHz()
        {
            try
            {
                using (var key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0"))
                {
                    if (key != null)
                    {
                        object v = key.GetValue("~MHz");
                        if (v != null)
                        {
                            double mhz = Convert.ToDouble(v);
                            if (mhz >= 500 && mhz <= 10000) return mhz;
                        }
                    }
                }
            }
            catch { }
            return 3000.0;
        }

        private static void QueryPrimaryGpuFromRegistry(out double? vramMB, out string gpuName)
        {
            vramMB = null;
            gpuName = "GPU";
            try
            {
                using (var root = Registry.LocalMachine.OpenSubKey(@"SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"))
                {
                    if (root == null) return;
                    foreach (string subName in root.GetSubKeyNames())
                    {
                        if (!Regex.IsMatch(subName, @"^\d{4}$")) continue;
                        using (var sub = root.OpenSubKey(subName))
                        {
                            if (sub == null) continue;
                            string desc = Convert.ToString(sub.GetValue("DriverDesc")) ?? "";
                            string low = desc.ToLowerInvariant();
                            if (string.IsNullOrWhiteSpace(desc) ||
                                low.Contains("basic display") || low.Contains("virtual") ||
                                low.Contains("oray") || low.Contains("mumu") || low.Contains("parsec"))
                                continue;

                            object raw = sub.GetValue("HardwareInformation.qwMemorySize") ?? sub.GetValue("HardwareInformation.MemorySize");
                            if (raw == null) continue;
                            double mb = 0;
                            if (raw is long) mb = (ulong)(long)raw / 1048576.0;
                            else if (raw is int) mb = unchecked((uint)(int)raw) / 1048576.0;
                            else if (raw is byte[])
                            {
                                byte[] b = (byte[])raw;
                                if (b.Length >= 8) mb = BitConverter.ToUInt64(b, 0) / 1048576.0;
                                else if (b.Length >= 4) mb = BitConverter.ToUInt32(b, 0) / 1048576.0;
                            }

                            if (mb >= 256 && (!vramMB.HasValue || mb > vramMB.Value))
                            {
                                vramMB = Math.Round(mb);
                                gpuName = desc.Trim();
                            }
                        }
                    }
                }
            }
            catch { }
        }

        private static string FindNvidiaSmi()
        {
            string[] paths = {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "nvidia-smi.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"NVIDIA Corporation\NVSMI\nvidia-smi.exe")
            };
            foreach (var p in paths) if (File.Exists(p)) return p;
            return null;
        }

        public static int GetDisplayRefreshHz(string deviceName)
        {
            try
            {
                var dm = new DEVMODE();
                dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
                if (EnumDisplaySettings(string.IsNullOrEmpty(deviceName) ? null : deviceName, -1, ref dm))
                {
                    if (dm.dmDisplayFrequency >= 24 && dm.dmDisplayFrequency <= 1000)
                        return dm.dmDisplayFrequency;
                }
            }
            catch { }
            return 60;
        }

        private void InitPdhQuery()
        {
            try
            {
                if (_pdhQuery != IntPtr.Zero)
                {
                    PdhCloseQuery(_pdhQuery);
                    _pdhQuery = IntPtr.Zero;
                }
                _hGpuEng = _hGpuDed = _hGpuShr = _hCpuPerf = _hDiskRead = _hDiskWrite = IntPtr.Zero;
                if (PdhOpenQuery(null, IntPtr.Zero, out _pdhQuery) != 0) return;

                PdhAddEnglishCounter(_pdhQuery, @"\GPU Engine(*)\Utilization Percentage", IntPtr.Zero, out _hGpuEng);
                PdhAddEnglishCounter(_pdhQuery, @"\GPU Adapter Memory(*)\Dedicated Usage", IntPtr.Zero, out _hGpuDed);
                PdhAddEnglishCounter(_pdhQuery, @"\GPU Adapter Memory(*)\Shared Usage", IntPtr.Zero, out _hGpuShr);
                PdhAddEnglishCounter(_pdhQuery, @"\Processor Information(_Total)\% Processor Performance", IntPtr.Zero, out _hCpuPerf);
                PdhAddEnglishCounter(_pdhQuery, @"\PhysicalDisk(_Total)\Disk Read Bytes/sec", IntPtr.Zero, out _hDiskRead);
                PdhAddEnglishCounter(_pdhQuery, @"\PhysicalDisk(_Total)\Disk Write Bytes/sec", IntPtr.Zero, out _hDiskWrite);

                PdhCollectQueryData(_pdhQuery);
                _lastPdhRefresh = DateTime.UtcNow;
            }
            catch { }
        }

        private static double? ReadPdhScalar(IntPtr h)
        {
            if (h == IntPtr.Zero) return null;
            uint type;
            PDH_FMT_COUNTERVALUE val;
            if (PdhGetFormattedCounterValue(h, PDH_FMT_DOUBLE, out type, out val) == 0 &&
                (val.CStatus == 0 || val.CStatus == 1) &&
                !double.IsNaN(val.DoubleValue) && !double.IsInfinity(val.DoubleValue))
            {
                return val.DoubleValue;
            }
            return null;
        }

        private static List<KeyValuePair<string, double>> ReadPdhArray(IntPtr h)
        {
            var list = new List<KeyValuePair<string, double>>();
            if (h == IntPtr.Zero) return list;
            uint bufSize = 0, itemCount = 0;
            uint res = PdhGetFormattedCounterArray(h, PDH_FMT_DOUBLE, ref bufSize, ref itemCount, IntPtr.Zero);
            if (res != PDH_MORE_DATA || bufSize == 0) return list;

            IntPtr buf = Marshal.AllocHGlobal((int)bufSize);
            try
            {
                res = PdhGetFormattedCounterArray(h, PDH_FMT_DOUBLE, ref bufSize, ref itemCount, buf);
                if (res != 0) return list;
                int stride = Marshal.SizeOf(typeof(PDH_FMT_COUNTERVALUE_ITEM));
                for (int i = 0; i < (int)itemCount; i++)
                {
                    var item = (PDH_FMT_COUNTERVALUE_ITEM)Marshal.PtrToStructure(
                        IntPtr.Add(buf, i * stride), typeof(PDH_FMT_COUNTERVALUE_ITEM));
                    if ((item.FmtValue.CStatus == 0 || item.FmtValue.CStatus == 1) &&
                        !double.IsNaN(item.FmtValue.DoubleValue) && item.FmtValue.DoubleValue >= 0)
                    {
                        string name = Marshal.PtrToStringUni(item.SzName) ?? "";
                        list.Add(new KeyValuePair<string, double>(name, item.FmtValue.DoubleValue));
                    }
                }
            }
            finally { Marshal.FreeHGlobal(buf); }
            return list;
        }

        private SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION[] QueryPerCoreTimes()
        {
            int stride = Marshal.SizeOf(typeof(SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION));
            int size = stride * _logicalCores;
            IntPtr buf = Marshal.AllocHGlobal(size);
            try
            {
                int retLen;
                if (NtQuerySystemInformation(8, buf, size, out retLen) != 0)
                    return null;
                int count = Math.Min(_logicalCores, retLen / stride);
                var arr = new SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION[count];
                for (int i = 0; i < count; i++)
                {
                    arr[i] = (SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION)Marshal.PtrToStructure(
                        IntPtr.Add(buf, i * stride), typeof(SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION));
                }
                return arr;
            }
            catch { return null; }
            finally { Marshal.FreeHGlobal(buf); }
        }

        private void SnapshotNetwork()
        {
            _prevNetBytes.Clear();
            try
            {
                foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (nic.OperationalStatus != OperationalStatus.Up) continue;
                    if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                        nic.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                    var st = nic.GetIPv4Statistics();
                    _prevNetBytes[nic.Id] = new[] { st.BytesReceived, st.BytesSent };
                }
            }
            catch { }
            _prevNetTime = DateTime.UtcNow;
        }

        private void PollNvidia(DateTime now)
        {
            if (string.IsNullOrEmpty(_nvidiaSmiPath) || (now - _lastNvidiaTry).TotalSeconds < 1.1) return;
            _lastNvidiaTry = now;
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = _nvidiaSmiPath,
                    Arguments = "--query-gpu=utilization.gpu,power.draw,temperature.gpu,fan.speed,memory.used,memory.total,clocks.current.graphics --format=csv,noheader,nounits",
                    RedirectStandardOutput = true,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                using (var proc = Process.Start(psi))
                {
                    if (proc == null) return;
                    string output = proc.StandardOutput.ReadToEnd();
                    proc.WaitForExit(1000);
                    string line = output.Trim().Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0];
                    string[] p = line.Split(',');
                    if (p.Length >= 7)
                    {
                        _nvLoad = ParseOpt(p[0]);
                        _nvPower = ParseOpt(p[1]);
                        _nvTemp = ParseOpt(p[2]);
                        _nvFan = ParseOpt(p[3]);
                        _nvMemUsed = ParseOpt(p[4]);
                        _nvMemTotal = ParseOpt(p[5]);
                        _nvClock = ParseOpt(p[6]);
                    }
                }
            }
            catch { }
        }

        private void PollLibreHardwareMonitor(DateTime now)
        {
            double waitSec = _lhmReachable ? 2.5 : 30.0;
            if ((now - _lastLhmTry).TotalSeconds < waitSec) return;
            _lastLhmTry = now;
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:8085/data.json");
                req.Timeout = 200;
                req.ReadWriteTimeout = 200;
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string json = sr.ReadToEnd();
                    _lhmReachable = true;
                    // Lightweight pattern extraction for common CPU/GPU sensors
                    _lhmCpuTemp = ExtractLhmSensor(json, @"(?:CPU Package|Core \(Tctl/Tdie\)|Tctl/Tdie)""[^}]*""Value""\s*:\s*""([0-9]+(?:[.,][0-9]+)?)\s*°C");
                    _lhmCpuPower = ExtractLhmSensor(json, @"(?:CPU Package|Package)""[^}]*""Value""\s*:\s*""([0-9]+(?:[.,][0-9]+)?)\s*W");
                    _lhmCpuFan = ExtractLhmSensor(json, @"(?:CPU Fan|Fan #1)""[^}]*""Value""\s*:\s*""([0-9]+(?:[.,][0-9]+)?)\s*RPM");
                    _lhmGpuTemp = ExtractLhmSensor(json, @"(?:GPU Core|GPU Edge)""[^}]*""Value""\s*:\s*""([0-9]+(?:[.,][0-9]+)?)\s*°C");
                    _lhmGpuPower = ExtractLhmSensor(json, @"(?:GPU Package|GPU Core)""[^}]*""Value""\s*:\s*""([0-9]+(?:[.,][0-9]+)?)\s*W");
                    _lhmGpuClock = ExtractLhmSensor(json, @"(?:GPU Core)""[^}]*""Value""\s*:\s*""([0-9]+(?:[.,][0-9]+)?)\s*MHz");
                }
            }
            catch
            {
                _lhmReachable = false;
            }
        }

        private static double? ExtractLhmSensor(string json, string pattern)
        {
            var m = Regex.Match(json, pattern, RegexOptions.IgnoreCase);
            if (!m.Success) return null;
            double v;
            if (double.TryParse(m.Groups[1].Value.Replace(',', '.'), NumberStyles.Float, Inv, out v) && v > 0)
                return v;
            return null;
        }

        private static double? ParseOpt(string s)
        {
            double v;
            return double.TryParse((s ?? "").Trim(), NumberStyles.Float, Inv, out v) ? (double?)v : null;
        }

        public string CollectJson(string activeScreenDevice)
        {
            DateTime now = DateTime.UtcNow;

            // 1. CPU total + per-core utilization via NtQuerySystemInformation
            double cpuTotal = 0;
            var perCore = new double[_logicalCores];
            var curCpu = QueryPerCoreTimes();
            if (curCpu != null && _prevCpuTimes != null && curCpu.Length == _prevCpuTimes.Length)
            {
                double sum = 0;
                for (int i = 0; i < curCpu.Length; i++)
                {
                    long dIdle = curCpu[i].IdleTime - _prevCpuTimes[i].IdleTime;
                    long dTotal = (curCpu[i].KernelTime - _prevCpuTimes[i].KernelTime) +
                                  (curCpu[i].UserTime - _prevCpuTimes[i].UserTime);
                    double pct = dTotal > 0 ? Math.Max(0, Math.Min(100, (1.0 - (double)dIdle / dTotal) * 100.0)) : 0;
                    perCore[i] = Math.Round(pct, 1);
                    sum += pct;
                }
                cpuTotal = curCpu.Length > 0 ? sum / curCpu.Length : 0;
            }
            _prevCpuTimes = curCpu;

            // 2. Native PDH: GPU Load, GPU VRAM, CPU Boost %, Disk R/W
            if (_pdhQuery != IntPtr.Zero && (now - _lastPdhRefresh).TotalSeconds > 28.0)
            {
                InitPdhQuery();
                System.Threading.Thread.Sleep(80);
            }
            if (_pdhQuery != IntPtr.Zero) PdhCollectQueryData(_pdhQuery);

            double? cpuPerfPct = ReadPdhScalar(_hCpuPerf);
            double? cpuMHz = cpuPerfPct.HasValue && cpuPerfPct.Value > 5
                ? Math.Round(_cpuBaseMHz * (cpuPerfPct.Value / 100.0))
                : (double?)Math.Round(_cpuBaseMHz);

            double diskReadMBs = Math.Max(0, (ReadPdhScalar(_hDiskRead) ?? 0) / 1048576.0);
            double diskWriteMBs = Math.Max(0, (ReadPdhScalar(_hDiskWrite) ?? 0) / 1048576.0);

            // GPU Adapter Memory
            var dedByLuid = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            foreach (var kv in ReadPdhArray(_hGpuDed))
            {
                double prev;
                dedByLuid.TryGetValue(kv.Key, out prev);
                if (kv.Value >= prev) dedByLuid[kv.Key] = kv.Value;
            }
            var shrByLuid = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            foreach (var kv in ReadPdhArray(_hGpuShr))
            {
                double prev;
                shrByLuid.TryGetValue(kv.Key, out prev);
                if (kv.Value >= prev) shrByLuid[kv.Key] = kv.Value;
            }

            double? pdhVramUsedMB = null;
            double pdhVramShrMB = 0;
            if (dedByLuid.Count > 0)
            {
                string best = null;
                double bestVal = -1;
                foreach (var kv in dedByLuid)
                {
                    if (kv.Value > bestVal) { bestVal = kv.Value; best = kv.Key; }
                }
                if (bestVal > 0 || string.IsNullOrEmpty(_primaryLuid)) _primaryLuid = best;
                if (!string.IsNullOrEmpty(_primaryLuid))
                {
                    double dv, sv;
                    if (dedByLuid.TryGetValue(_primaryLuid, out dv)) pdhVramUsedMB = dv / 1048576.0;
                    if (shrByLuid.TryGetValue(_primaryLuid, out sv)) pdhVramShrMB = sv / 1048576.0;
                }
            }

            // GPU Engine Utilization (Task Manager sum-per-engine-type max)
            double? pdhGpuLoad = null;
            string luidTag = null;
            if (!string.IsNullOrEmpty(_primaryLuid))
            {
                var m = Regex.Match(_primaryLuid, @"luid_0x[0-9a-f]+_0x[0-9a-f]+", RegexOptions.IgnoreCase);
                if (m.Success) luidTag = m.Value.ToLowerInvariant();
            }
            var engSums = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            foreach (var kv in ReadPdhArray(_hGpuEng))
            {
                string low = kv.Key.ToLowerInvariant();
                if (luidTag != null && !low.Contains(luidTag)) continue;
                var m = Regex.Match(low, @"engtype_([a-z0-9_]+)");
                string etype = m.Success ? m.Groups[1].Value : "3d";
                double prev;
                engSums.TryGetValue(etype, out prev);
                engSums[etype] = prev + kv.Value;
            }
            if (engSums.Count > 0)
            {
                double mx = 0;
                foreach (double v in engSums.Values) if (v > mx) mx = v;
                pdhGpuLoad = Math.Min(100.0, mx);
            }

            PollNvidia(now);
            PollLibreHardwareMonitor(now);

            double gpuLoad = _nvLoad ?? pdhGpuLoad ?? 0.0;
            double? vramUsedMB = _nvMemUsed ?? pdhVramUsedMB;
            double? vramTotalMB = _nvMemTotal ?? _regVramTotalMB;
            if (vramUsedMB.HasValue && (!vramTotalMB.HasValue || vramUsedMB.Value > vramTotalMB.Value))
            {
                vramTotalMB = Math.Max(vramTotalMB ?? 4096.0, Math.Floor(vramUsedMB.Value / 4096.0 + 1.0) * 4096.0);
            }

            // 3. Memory & Swap via GlobalMemoryStatusEx
            var mem = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf(typeof(MEMORYSTATUSEX)) };
            GlobalMemoryStatusEx(ref mem);
            double memTotalGB = mem.ullTotalPhys / 1073741824.0;
            double memUsedGB = (mem.ullTotalPhys - mem.ullAvailPhys) / 1073741824.0;
            double memRatio = mem.ullTotalPhys > 0 ? memUsedGB / memTotalGB : 0;

            double swapTotalGB = mem.ullTotalPageFile > mem.ullTotalPhys
                ? (mem.ullTotalPageFile - mem.ullTotalPhys) / 1073741824.0
                : mem.ullTotalPageFile / 1073741824.0;
            double commitUsedGB = (mem.ullTotalPageFile - mem.ullAvailPageFile) / 1073741824.0;
            double swapUsedGB = Math.Max(0, Math.Min(swapTotalGB, commitUsedGB - memUsedGB));

            // 4. Disks (every 10s)
            if ((now - _lastDiskScan).TotalSeconds > 10.0)
            {
                _lastDiskScan = now;
                var dsb = new StringBuilder("[");
                bool first = true;
                foreach (var d in DriveInfo.GetDrives())
                {
                    try
                    {
                        if (d.DriveType != DriveType.Fixed || !d.IsReady || d.TotalSize < 1073741824L) continue;
                        double tot = d.TotalSize / 1073741824.0;
                        double used = (d.TotalSize - d.TotalFreeSpace) / 1073741824.0;
                        double pct = tot > 0 ? used / tot * 100.0 : 0;
                        if (!first) dsb.Append(',');
                        first = false;
                        dsb.Append("{\"mount\":\"").Append(Escape(d.Name.TrimEnd('\\')))
                           .Append("\",\"usedGB\":").Append(used.ToString("0.0", Inv))
                           .Append(",\"totalGB\":").Append(tot.ToString("0.0", Inv))
                           .Append(",\"pct\":").Append(pct.ToString("0.0", Inv)).Append('}');
                    }
                    catch { }
                }
                dsb.Append(']');
                _cachedDisksJson = dsb.ToString();
            }

            // 5. Network I/O
            double dtNet = Math.Max(0.05, (now - _prevNetTime).TotalSeconds);
            _prevNetTime = now;
            double totalRx = 0, totalTx = 0, bestRate = -1;
            string bestIface = _activeIface;
            try
            {
                foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (nic.OperationalStatus != OperationalStatus.Up) continue;
                    if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                        nic.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                    string low = nic.Name.ToLowerInvariant();
                    if (low.Contains("vethernet") || low.Contains("virtual")) continue;

                    var st = nic.GetIPv4Statistics();
                    long rxNow = st.BytesReceived, txNow = st.BytesSent;
                    long[] prev;
                    if (_prevNetBytes.TryGetValue(nic.Id, out prev))
                    {
                        double rx = Math.Max(0, (rxNow - prev[0]) / dtNet / 1048576.0);
                        double tx = Math.Max(0, (txNow - prev[1]) / dtNet / 1048576.0);
                        totalRx += rx;
                        totalTx += tx;
                        if (rx + tx > bestRate || bestIface == "NET")
                        {
                            bestRate = rx + tx;
                            bestIface = nic.Name;
                        }
                    }
                    _prevNetBytes[nic.Id] = new[] { rxNow, txNow };
                }
            }
            catch { }
            _activeIface = bestIface.Length > 14 ? bestIface.Substring(0, 14) : bestIface;

            // 6. Battery & Uptime & Processes
            var ps = SystemInformation.PowerStatus;
            bool hasBattery = ps.BatteryChargeStatus != BatteryChargeStatus.Unknown &&
                              (ps.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) == 0 &&
                              ps.BatteryLifePercent >= 0f && ps.BatteryLifePercent <= 1.0f;
            double? batPct = hasBattery ? Math.Round(Math.Max(0, Math.Min(100, ps.BatteryLifePercent * 100.0)), 1) : (double?)null;
            bool plugged = ps.PowerLineStatus == PowerLineStatus.Online;

            ulong upSec = GetTickCount64() / 1000UL;
            ulong uh = upSec / 3600UL, um = (upSec % 3600UL) / 60UL;
            string uptimeShort = uh >= 48
                ? string.Format(Inv, "{0}D {1:00}H", uh / 24UL, uh % 24UL)
                : string.Format(Inv, "{0:00}H {1:00}M", uh, um);

            if ((now - _lastProcScan).TotalSeconds > 5.0)
            {
                _lastProcScan = now;
                try
                {
                    var procs = Process.GetProcesses();
                    _procCount = procs.Length;
                    int threads = 0;
                    foreach (var p in procs)
                    {
                        try { threads += p.Threads.Count; } catch { }
                        finally { p.Dispose(); }
                    }
                    _threadCount = threads;
                }
                catch { }
            }

            int refreshHz = GetDisplayRefreshHz(activeScreenDevice);

            // Build compact JSON payload
            var sb = new StringBuilder(1024);
            sb.Append('{');
            sb.Append("\"at\":").Append(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            sb.Append(",\"cpuLoadPct\":").Append(cpuTotal.ToString("0.0", Inv));
            sb.Append(",\"gpuLoadPct\":").Append(gpuLoad.ToString("0.0", Inv));
            sb.Append(",\"mem\":").Append(memRatio.ToString("0.0000", Inv));
            sb.Append(",\"memUsedGB\":").Append(memUsedGB.ToString("0.0", Inv));
            sb.Append(",\"memTotalGB\":").Append(memTotalGB.ToString("0.0", Inv));
            sb.Append(",\"swapUsedGB\":").Append(swapUsedGB.ToString("0.0", Inv));
            sb.Append(",\"swapTotalGB\":").Append(swapTotalGB.ToString("0.0", Inv));
            sb.Append(",\"cpuMHz\":").Append(OptNum(cpuMHz, "0"));
            sb.Append(",\"gpuMHz\":").Append(OptNum(_nvClock ?? _lhmGpuClock, "0"));
            sb.Append(",\"cpuTempC\":").Append(OptNum(_lhmCpuTemp, "0.0"));
            sb.Append(",\"gpuTempC\":").Append(OptNum(_nvTemp ?? _lhmGpuTemp, "0.0"));
            sb.Append(",\"cpuPowerW\":").Append(OptNum(_lhmCpuPower, "0.0"));
            sb.Append(",\"gpuPowerW\":").Append(OptNum(_nvPower ?? _lhmGpuPower, "0.0"));
            sb.Append(",\"cpuFanRpm\":").Append(OptNum(_lhmCpuFan, "0"));
            sb.Append(",\"gpuFanPct\":").Append(OptNum(_nvFan, "0"));
            sb.Append(",\"gpuMemoryUsedMB\":").Append(OptNum(vramUsedMB, "0.0"));
            sb.Append(",\"gpuMemoryTotalMB\":").Append(OptNum(vramTotalMB, "0.0"));
            sb.Append(",\"gpuSharedUsedMB\":").Append(pdhVramShrMB.ToString("0.0", Inv));
            sb.Append(",\"gpuSharedGB\":").Append((pdhVramShrMB / 1024.0).ToString("0.0", Inv));
            sb.Append(",\"cpuPerCore\":[");
            for (int i = 0; i < perCore.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append(perCore[i].ToString("0.0", Inv));
            }
            sb.Append(']');
            sb.Append(",\"cpuCores\":\"").Append(_physicalCores).Append("C / ").Append(_logicalCores).Append("T\"");
            sb.Append(",\"gpuName\":\"").Append(Escape(_gpuName)).Append('"');
            sb.Append(",\"disks\":").Append(_cachedDisksJson);
            sb.Append(",\"diskReadMBs\":").Append(diskReadMBs.ToString("0.00", Inv));
            sb.Append(",\"diskWriteMBs\":").Append(diskWriteMBs.ToString("0.00", Inv));
            sb.Append(",\"netIface\":\"").Append(Escape(_activeIface)).Append('"');
            sb.Append(",\"netDownMBs\":").Append(totalRx.ToString("0.000", Inv));
            sb.Append(",\"netUpMBs\":").Append(totalTx.ToString("0.000", Inv));
            sb.Append(",\"hasBattery\":").Append(hasBattery ? "true" : "false");
            sb.Append(",\"batteryPct\":").Append(OptNum(batPct, "0.0"));
            sb.Append(",\"powerPlugged\":").Append(plugged ? "true" : "false");
            sb.Append(",\"uptimeShort\":\"").Append(Escape(uptimeShort)).Append('"');
            sb.Append(",\"procCount\":").Append(_procCount);
            sb.Append(",\"threadCount\":").Append(_threadCount);
            sb.Append(",\"refreshHz\":").Append(refreshHz);
            sb.Append('}');
            return sb.ToString();
        }

        private static string OptNum(double? v, string fmt)
        {
            return v.HasValue && !double.IsNaN(v.Value) && !double.IsInfinity(v.Value)
                ? v.Value.ToString(fmt, Inv)
                : "null";
        }

        private static string Escape(string s)
        {
            return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        public void Dispose()
        {
            if (_pdhQuery != IntPtr.Zero)
            {
                PdhCloseQuery(_pdhQuery);
                _pdhQuery = IntPtr.Zero;
            }
        }
    }
}
