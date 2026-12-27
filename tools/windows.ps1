param([string]$Evidence = 'build/package', [string]$Package)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/..").Path
Set-Location -LiteralPath $root
$identity=Get-Content generated/windows.json -Raw | ConvertFrom-Json
$manifest=Get-Content atlas-release.json -Raw | ConvertFrom-Json
if((Get-FileHash atlas-release.json).Hash -ne $identity.manifestSha256){throw "Release mismatch"}
$version='1.0.2903.40'
$hash='EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'
$native=Join-Path $root 'windows/build'
$deps=Join-Path $native 'deps'
$stage=Join-Path $native ('stage-'+[guid]::NewGuid().ToString('N'))
foreach($folder in @($Evidence,$deps,$stage)){New-Item -ItemType Directory -Force -Path $folder | Out-Null}
if(!$Package){
 $Package=Join-Path $deps 'webview2.nupkg'
 if(!(Test-Path -LiteralPath $Package)){Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $Package}
}
if((Get-FileHash -LiteralPath $Package).Hash -ne $hash){throw 'WebView2 digest mismatch'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($Package)
try{
 foreach($name in 'lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll'){
   $entry=$zip.GetEntry($name)
   [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Join-Path $deps $entry.Name),$true)
 }
}finally{$zip.Dispose()}
@"
using System.Reflection;
[assembly: AssemblyVersion("$($identity.fileVersion)")]
[assembly: AssemblyFileVersion("$($identity.fileVersion)")]
[assembly: AssemblyInformationalVersion("$($identity.informationalVersion)")]
internal static class Identity {
 public const string Origin="$($identity.origin)", Prefix="$($identity.event)", Profile="$($identity.profile)";
 public const string Title="$($manifest.product) $($manifest.codename) $($manifest.version)", Product="$($identity.identity)";
 public const int Protocol=$($manifest.formats.host);
}
"@ | Set-Content -LiteralPath "$native/Identity.cs" -Encoding utf8
$compiler="$env:windir/Microsoft.NET/Framework64/v4.0.30319/MSBuild.exe"
& $compiler windows/Atlas.csproj /t:Rebuild /nologo /verbosity:diagnostic *> "$Evidence/msbuild.log"
if($LASTEXITCODE){Get-Content "$Evidence/msbuild.log" -Tail 15;throw 'MSBuild failed'}
Copy-Item -LiteralPath "$native/native/Atlas.exe","$native/libs/Launch.jar",'generated/windows.json' -Destination $stage
Copy-Item -Path "$deps/*.dll" -Destination $stage
Copy-Item -LiteralPath build/site -Recurse -Destination $stage
& "$env:JAVA_HOME/bin/jlink.exe" --add-modules java.base --no-header-files --no-man-pages --strip-debug --output "$stage/runtime"
if($LASTEXITCODE){throw 'Runtime packaging failed'}
@('@echo off','"%~dp0runtime\bin\javaw.exe" -jar "%~dp0Launch.jar"') | Set-Content -LiteralPath "$stage/Lecture Atlas.cmd" -Encoding ascii
$path=Join-Path (Resolve-Path $Evidence) 'Prometheus-windows-x64.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($stage,$path)
Get-FileHash -LiteralPath $path
