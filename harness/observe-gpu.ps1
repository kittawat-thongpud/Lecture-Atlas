# Optional read-only Windows process counter. Run separately from the timing driver.
# Supply the PID of a competing GPU process. Missing counters never mean zero use.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$ProcessId,
 [Parameter(Mandatory)][string]$OutputCsv,
 [ValidateRange(1,60)][int]$PeriodSeconds=2,
 [ValidateRange(1,7200)][int]$Samples=900
)
$ErrorActionPreference='Stop'
$category=[System.Diagnostics.PerformanceCounterCategory]::new('GPU Engine')
$instances=@($category.GetInstanceNames() | Where-Object { $_ -like "pid_${ProcessId}_*_engtype_3D" })
if(!$instances.Count){throw "No 3D engine counters for PID $ProcessId"}
$started=(Get-Process -Id $ProcessId).StartTime
$counters=@()
$stream=$null
try{
 foreach($instance in $instances){
  $counter=[System.Diagnostics.PerformanceCounter]::new('GPU Engine','Utilization Percentage',$instance)
  $counters+=$counter
  $null=$counter.NextValue()
 }
 $file=[IO.File]::Open($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputCsv),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
 $stream=[IO.StreamWriter]::new($file)
 $stream.AutoFlush=$true
 $stream.WriteLine('time,epoch,pct,engine')
 for($i=0;$i -lt $Samples;$i++){
  Start-Sleep -Seconds $PeriodSeconds
  $owner=Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if(!$owner -or $owner.StartTime -ne $started){break}
  foreach($counter in $counters){
   $value=$counter.NextValue().ToString('R',[Globalization.CultureInfo]::InvariantCulture)
   $time=[DateTimeOffset]::Now
   $stream.WriteLine("$($time.ToString('o')),$($time.ToUnixTimeMilliseconds()),$value,$($counter.InstanceName)")
  }
 }
}finally{
 if($stream){$stream.Dispose()}
 foreach($counter in $counters){$counter.Dispose()}
}
