# Run after node tools/site.mjs. Uses an empty evidence folder, two fresh browsers and a read-only 3D counter.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$Results,
 [ValidateSet('msedge','chrome')][string]$Channel='msedge',
 [switch]$FullCadence
)
$ErrorActionPreference='Stop'
$folder=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Results)
if(Test-Path -LiteralPath $folder){throw 'Choose a new output folder'}
$null=New-Item -ItemType Directory -Path $folder
$root=Split-Path $PSScriptRoot
$serial=(Get-Content -Raw (Join-Path $root 'atlas-release.json')|ConvertFrom-Json).buildSerial
$meter=Join-Path $folder 'gpu.jsonl'
$settings=@{
 RESULTS=$folder;GPU_LOG=$meter;CHANNEL=$Channel;INK=5000;GIFS=8;LINES=50;LOOPS=30
 FRAMES=16;BATCH=24;PRED=1;CONTROL=240;RUN='solo';BRUSHES='brush';ORDER='legacy'
 INTERLEAVE='0';PROFILE=$null;COUNT_PAINT=$null;DIAG=$null;SITE=(Join-Path $root 'build/site')
}
if($FullCadence){$settings.FRAMES=48;$settings.BATCH=8}
$previous=@{}
foreach($key in $settings.Keys){$previous[$key]=[Environment]::GetEnvironmentVariable($key)}
$collector=Start-Job -FilePath (Join-Path $PSScriptRoot 'gpu-sampler.ps1') -ArgumentList $meter
try{
 foreach($key in $settings.Keys){[Environment]::SetEnvironmentVariable($key,$settings[$key])}
 foreach($item in 'legacy',"b$serial"){
  $env:ORDER=$item
  & node (Join-Path $PSScriptRoot 'dense-soak.cjs') *> (Join-Path $folder "solo-$item.log")
  $status=$LASTEXITCODE
  $data=Get-Content -Raw (Join-Path $folder "solo-$Channel-$item.json")|ConvertFrom-Json
  if($status -and !($data.stats -and !$data.verify -and $data.runs.Count -eq $settings.LOOPS)){throw "$item did not finish the timed workload"}
  if($status){Write-Warning "$item verification failed after timing, inspect log"}
 }
}finally{
 foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key])}
 $null=New-Item -ItemType File -Path "$meter.stop"
 $null=Wait-Job -Job $collector
 Receive-Job -Job $collector
 Remove-Job -Job $collector
}
& node (Join-Path $PSScriptRoot 'gpu-compare.cjs') (Join-Path $folder "solo-$Channel-legacy.json") (Join-Path $folder "solo-$Channel-b$serial.json") $meter |
 Set-Content -Encoding utf8 (Join-Path $folder 'comparison.json')
exit $LASTEXITCODE
