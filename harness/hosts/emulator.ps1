param([Parameter(Mandatory)][string]$Evidence,[Parameter(Mandatory)][string]$Serial,[ValidateRange(900,1420)][int]$EndY=1150)
$ErrorActionPreference='Stop'
if($Serial -notmatch '^emulator-\d+$'){throw 'Disposable emulator required'}
function Invoke-ProbeAdb {
    $result=& adb -s $Serial @args
    if($LASTEXITCODE){throw "ADB failed $args"}
    $result
}
if((Invoke-ProbeAdb emu avd name)[0].Trim() -ne 'atlas_probe'){throw 'Refusing another AVD'}
Add-Type -AssemblyName System.Drawing
$version=Get-Content generated/android.json -Raw | ConvertFrom-Json
$app=$version.applicationId
$path=Join-Path $Evidence 'Prometheus-debug.apk'
if((Invoke-ProbeAdb shell wm size) -notmatch '1080x2340'){throw 'AVD geometry'}
if(((Invoke-ProbeAdb install -r $path) -join ' ') -notmatch 'Success'){throw 'Install failed'}
function Open-TestCanvas {
    Invoke-ProbeAdb shell am force-stop $app | Out-Host
    Invoke-ProbeAdb shell am start -W -n "$app/.MainActivity" | Out-Host
    Start-Sleep -Seconds 3
    if(!(Invoke-ProbeAdb shell pidof $app)){throw 'Host crashed'}
}
function Get-InkCount([string]$name){
    $f=Join-Path $Evidence "$name.png"
    Invoke-ProbeAdb shell screencap -p /data/local/tmp/atlas.png | Out-Host
    Invoke-ProbeAdb pull /data/local/tmp/atlas.png $f | Out-Host
    $bitmap=[Drawing.Bitmap]::new($f)
    $count=0
    try{
        if($name -eq 'open' -and ($bitmap.GetPixel(120,1150).R -lt 250 -or $bitmap.GetPixel(960,$EndY).R -lt 250)){throw 'Fixture requires clean centered paper'}
        for($i=120;$i -lt 960;$i++){
            $y=1150+($i-120)*$slope
            for($j=-10;$j -le 10;$j++){
                if($bitmap.GetPixel($i,[int]$y+$j).R -lt 235){$count++}
            }
        }
    } finally {$bitmap.Dispose()}
    return $count
}
$end=$EndY
$slope=($end-1150)/840
Open-TestCanvas
$before=Get-InkCount 'open'
Invoke-ProbeAdb shell input stylus swipe 120 1150 960 $end 820
Start-Sleep -Seconds 2
$draw=Get-InkCount 'draw'
Open-TestCanvas
$reopen=Get-InkCount 'reopen'
$record=@{end=$end;id=$app;serial=$Serial;api=(Invoke-ProbeAdb shell getprop ro.build.version.sdk);apk=(Get-FileHash $path).Hash;before=$before;draw=$draw;reopen=$reopen;version=$version.versionName;test='isolated AVD, synthetic stylus swipe and cold reopen'}
$record|ConvertTo-Json|Tee-Object -FilePath (Join-Path $Evidence 'android-smoke.json')
Invoke-ProbeAdb shell am force-stop $app
if($draw -lt $before+100 -or [Math]::Abs($reopen-$draw) -gt 30){throw 'Ink not persisted'}
