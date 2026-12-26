$ErrorActionPreference = 'Stop'
$src  = Split-Path -Parent $MyInvocation.MyCommand.Path
$proj = Split-Path -Parent $src
$lib  = Join-Path $src 'lib'
$ico  = Join-Path $src 'meridian.ico'
$outExe = Join-Path $proj 'MERIDIAN-System.exe'
$manifest = Join-Path $src 'app.manifest'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

# Auto-fetch official Microsoft.Web.WebView2 assemblies on first build from source
$coreDll = Join-Path $lib 'Microsoft.Web.WebView2.Core.dll'
$wfDll   = Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll'
$ldrDll  = Join-Path $lib 'WebView2Loader.dll'
if (-not ((Test-Path $coreDll) -and (Test-Path $wfDll) -and (Test-Path $ldrDll))) {
    Write-Host 'Downloading Microsoft.Web.WebView2 1.0.2903.40 from NuGet...'
    New-Item -ItemType Directory -Force -Path $lib | Out-Null
    $nupkg = Join-Path $src 'webview2.zip'
    $ext   = Join-Path $src 'wv2-pkg'
    Invoke-WebRequest -Uri 'https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40' -OutFile $nupkg
    if (Test-Path $ext) { Remove-Item -Recurse -Force $ext }
    Expand-Archive -Path $nupkg -DestinationPath $ext -Force
    Copy-Item (Join-Path $ext 'lib\net462\Microsoft.Web.WebView2.Core.dll') $lib -Force
    Copy-Item (Join-Path $ext 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') $lib -Force
    Copy-Item (Join-Path $ext 'runtimes\win-x64\native\WebView2Loader.dll') $lib -Force
    Remove-Item -Force $nupkg
    Remove-Item -Recurse -Force $ext
}

$argsList = @(
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    "/out:$outExe",
    "/win32icon:$ico",
    "/win32manifest:$manifest",
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    "/r:$coreDll",
    "/r:$wfDll",
    (Join-Path $src 'AppSettings.cs'),
    (Join-Path $src 'TelemetryCollector.cs'),
    (Join-Path $src 'WallpaperHost.cs'),
    (Join-Path $src 'MainForm.cs'),
    (Join-Path $src 'Program.cs')
)

& $csc @argsList
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Copy-Item $coreDll $proj -Force
Copy-Item $wfDll   $proj -Force
Copy-Item $ldrDll  $proj -Force

Write-Host "Built successfully: $outExe"
