#requires -Version 7.4
[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidateSet('Audit','Windows','Android','Marker','Seal')][string]$Mode,
 [Parameter(Mandatory)][string]$Packet,
 [Parameter(Mandatory)][string]$Session,
 [string]$Serial, [ValidateSet('Start','End')][string]$Edge,
 [switch]$FreshTestTablet
)
$ErrorActionPreference='Stop'
$Packet=[IO.Path]::GetFullPath($Packet)
$Session=[IO.Path]::GetFullPath($Session)
$tools=Join-Path $env:LOCALAPPDATA 'LectureBoard/android-toolchain'
$sdk=$env:ANDROID_HOME ?? (Join-Path $tools 'sdk')
$adb=Join-Path $sdk 'platform-tools/adb.exe'
if (!(Test-Path -LiteralPath $adb)) { $adb=(Get-Command adb.exe -ErrorAction SilentlyContinue).Source }
function Assert-Profile([string]$Folder) {
 for ($p=Get-Item -LiteralPath $Folder; $null -ne $p; $p=$p.Parent) {
    if($p.Attributes -band [IO.FileAttributes]::ReparsePoint){ throw 'Refuse aliased profile' }
 }
}
function Get-Stock([string]$Extension) {
 $provenance=Get-Content -LiteralPath (Join-Path $Packet 'provenance.json') -Raw | ConvertFrom-Json
 $asset=@($provenance.files|Where-Object { $_.name.EndsWith($Extension) })
 if ($asset.Count -ne 1) { throw 'Expected one asset' }
 $file=Join-Path $Packet $asset[0].name
 if ((Get-FileHash -LiteralPath $file).Hash -ne $asset[0].sha256) {throw 'Stock digest mismatch'}
 return $file
}
function Invoke-Tablet([string[]]$Arguments) {
 $reply=& $adb -s $Serial @Arguments
 if($LASTEXITCODE){throw "ADB command failed $($Arguments[0])"}
 $reply
}
$zip=Get-Stock '.zip'
$apk=Get-Stock '.apk'
if ($Mode -eq 'Audit') {
 $devices=if($adb){ @(& $adb devices -l | Select-Object -Skip 1 | Where-Object { $_ -match '\sdevice\s' }) }
 $sessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId
 $wv=@(Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Where-Object SessionId -eq $sessionId).Count
 [ordered]@{interactive=[Environment]::UserInteractive; sessionId=$sessionId; webviewProcesses=$wv
   adbAvailable=[bool]$adb; adbAuthorized=@($devices|Where-Object {$_}).Count
   suppliedOpticalFiles=@(Get-ChildItem -LiteralPath $Session -File -Recurse -ErrorAction SilentlyContinue | Where-Object Extension -in '.mp4','.mov','.mkv','.avi').Count
   verified120HzTraces=$null; verifiedOpticalFps=$null } | ConvertTo-Json
 return
}
if($Mode -in 'Marker','Seal'){
 Assert-Profile $Session
 if(Test-Path -LiteralPath "$Session/sha256.json"){throw 'Already sealed'}
 if($Mode -eq 'Seal'){
   $files=Get-ChildItem -LiteralPath $Session -File -Recurse | Where-Object FullName -NotMatch '\\(install|data)\\' |
     ForEach-Object { [ordered]@{path=[IO.Path]::GetRelativePath($Session,$_.FullName);sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant()} }
   ConvertTo-Json -InputObject @($files) | Set-Content -LiteralPath "$Session/sha256.json"
   return
 }
 if(!$Edge -or (Test-Path -LiteralPath "$Session/$Edge.json")){throw 'Unique marker edge required'}
 $clock=[Diagnostics.Stopwatch]
 $before=$clock::GetTimestamp()
 $up=if($Serial){ Invoke-Tablet @('shell','cat','/proc/uptime') }
 $sent=$clock::GetTimestamp()
 $saved=[Console]::BackgroundColor
 try {
   [Console]::BackgroundColor='White'
   [Console]::WriteLine((' '*60+"`n")*10)
   $after=$clock::GetTimestamp()
   Start-Sleep -Milliseconds 250
 } finally { [Console]::BackgroundColor=$saved }
 [ordered]@{edge=$Edge;tickFrequency=$clock::Frequency;queryStart=$before;deviceUptime=$up
   flashRequest=$sent;writeReturned=$after;utc=[datetime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content "$Session/$Edge.json"
 return
}
if(Test-Path -LiteralPath $Session){throw 'Use a fresh session folder'}
New-Item -ItemType Directory -Path $Session | Out-Null
Assert-Profile $Session
if($Mode -eq 'Windows'){
 if(![Environment]::UserInteractive){throw 'Interactive desktop required'}
 $data=Join-Path $Session data
 $profile=Join-Path $data WebView
 New-Item -ItemType Directory -Path $profile | Out-Null
 Assert-Profile $profile
 $key='LectureBoard-'+[BitConverter]::ToString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($profile.ToUpperInvariant())))
 $event=$null
 if([Threading.EventWaitHandle]::TryOpenExisting($key,[ref]$event)){$event.Dispose();throw 'Profile already active'}
 Expand-Archive -LiteralPath $zip -DestinationPath "$Session/install"
 $start=[Diagnostics.ProcessStartInfo]::new("$Session/install/LectureAtlas/LectureAtlas.exe")
 $start.UseShellExecute=$false
 $start.WorkingDirectory=Split-Path -Parent $start.FileName
 $start.Environment['LECTURE_BOARD_DATA_DIR']=$data
 foreach($k in @('WEBVIEW2_USER_DATA_FOLDER','LECTURE_ATLAS_PROMETHEUS_DATA_DIR')){$start.Environment.Remove($k)|Out-Null}
 $app=[Diagnostics.Process]::Start($start)
 for($i=0;$i -lt 60;$i++){
   Start-Sleep -Milliseconds 500
   if([Threading.EventWaitHandle]::TryOpenExisting($key,[ref]$event)){
      $event.Dispose()
      $wv=Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'"|Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profile,[StringComparison]::OrdinalIgnoreCase) }
      if($wv){break}
   }
 }
 if(!$wv){throw 'No verified event and WebView2 profile. Close this test instance.'}
 [ordered]@{launcher=$app.Id;profile=$profile;eventName=$key;wvIds=@($wv.ProcessId);stock=(Get-FileHash -LiteralPath $zip).Hash} | ConvertTo-Json |Set-Content "$Session/identity.json"
 return
}
if(!$Serial -or !$FreshTestTablet -or $Serial.StartsWith('emulator-')){throw 'Requires a dedicated fresh physical tablet'}
$id='com.lectureboard.workspace'
if(Invoke-Tablet @('shell','pm','list','packages',$id)){throw 'Existing installation, refusing to replace'}
$bt=Join-Path $sdk 'build-tools/35.0.0'
$prev=$env:JAVA_HOME
try{
 $env:JAVA_HOME=$prev ?? "$tools/jdk-17.0.17+10"
 $signature=& "$bt/apksigner.bat" verify --print-certs $apk
 if($LASTEXITCODE -or !($signature -match 'd6f3a8646f6cb3ca4c485e08eb5bda8b28c52b92408f804d6a92a8c601623b8a')){throw 'APK signer'}
}finally{$env:JAVA_HOME=$prev}
$pkg=& "$bt/aapt.exe" dump badging $apk
$xml=& "$bt/aapt.exe" dump xmltree $apk AndroidManifest.xml
if(!$pkg[0].Contains("name='$id' versionCode='55' versionName='0.4.49'") -or !($xml -match 'com\.lectureboard\.workspace\.clipboard')){throw 'Manifest identity'}
Invoke-Tablet @('install',$apk) | Set-Content "$Session/install.txt"
$state=Invoke-Tablet @('shell','dumpsys','package',$id)
if(!($state -match 'versionCode=55\b') -or !($state -match 'versionName=0\.4\.49\b') -or !($state -match 'com\.lectureboard\.workspace\.clipboard')){throw 'Installed identity'}
$state|Set-Content "$Session/package.txt"
Invoke-Tablet @('shell','dumpsys','display')|Set-Content "$Session/display.txt"
Invoke-Tablet @('shell','dumpsys','input')|Set-Content "$Session/input.txt"
Invoke-Tablet @('shell','monkey','-p',$id,'-c','android.intent.category.LAUNCHER','1')
