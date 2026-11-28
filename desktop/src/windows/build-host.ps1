param([Parameter(Mandatory=$true)][string]$OutputDirectory,
      [Parameter(Mandatory=$true)][string]$PackageCache)
$ErrorActionPreference = 'Stop'
$sdkVersion = '1.0.2903.40'
$sdkHash = 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'
$url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg"
$package = Join-Path $PackageCache "microsoft.web.webview2.$sdkVersion.nupkg"
function Get-SdkDigest([string]$Path) {
    $file = [IO.File]::OpenRead($Path)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($file)).Replace('-', '') }
    finally { $file.Dispose(); $sha.Dispose() }
}
[IO.Directory]::CreateDirectory($OutputDirectory) | Out-Null
[IO.Directory]::CreateDirectory($PackageCache) | Out-Null
if (!(Test-Path -LiteralPath $package) -or (Get-SdkDigest $package) -ne $sdkHash) {
    $download = Join-Path $PackageCache ([guid]::NewGuid().ToString() + '.partial')
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $download
        if ((Get-SdkDigest $download) -ne $sdkHash) { throw 'WebView2 SDK digest mismatch.' }
        Copy-Item -LiteralPath $download -Destination $package -Force
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($package)
try {
    foreach ($entry in @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll',
                         'runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt','NOTICE.txt')) {
        $item = $archive.GetEntry($entry)
        if ($null -ne $item) {
            [IO.Compression.ZipFileExtensions]::ExtractToFile($item, (Join-Path $OutputDirectory $item.Name), $true)
        }
    }
} finally {
    $archive.Dispose()
}
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ "/out:$OutputDirectory\WorkspaceWindow.exe" `
    "/r:$OutputDirectory\Microsoft.Web.WebView2.Core.dll" "/r:$OutputDirectory\Microsoft.Web.WebView2.WinForms.dll" `
    /r:System.Windows.Forms.dll /r:System.Drawing.dll "/win32manifest:$PSScriptRoot\WorkspaceWindow.manifest" `
    "/win32icon:$PSScriptRoot\LectureBoard.ico" "$PSScriptRoot\WorkspaceWindow.cs"
if ($LASTEXITCODE -ne 0) { throw 'The Windows workspace host failed to compile.' }
