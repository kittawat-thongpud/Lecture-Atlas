# Read-only Windows counters. Running Time and TimeStamp100nSec both use 100 ns.
param([Parameter(Mandatory)][string]$File,[int]$PeriodMs=500,[int]$MaxSamples=2400)
$ErrorActionPreference='Stop'
$category=[Diagnostics.PerformanceCounterCategory]::new('GPU Engine')
$last=@{}
$writer=[IO.StreamWriter]::new([IO.File]::Open($File,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read))
$writer.AutoFlush=$true
try {
 for($i=0;$i -lt $MaxSamples;$i++){
  $rows=$category.ReadCategory()['Running Time']
  $current=@{}
  $engines=@{}
  foreach($row in $rows.Values){
   $key=$row.InstanceName
   if($key -notmatch '^pid_(\d+)_(luid_.+_eng_\d+)_engtype_3d$'){continue}
   $owner=$Matches[1];$engine=$Matches[2]
   $current[$key]=$row.RawValue
   if(!$engines.ContainsKey($engine)){$engines[$engine]=@{}}
   if($last.ContainsKey($key)){
    $delta=$row.RawValue-$last[$key]
    if($delta -ge 0){$engines[$engine][$owner]=$delta}
   }
   $stamp=$row.Sample.TimeStamp100nSec
  }
  if(!$engines.Count){throw 'No GPU 3D counters'}
  $time=[DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  if($i -and $stamp -gt $prior){
   $writer.WriteLine((@{start=$start;end=$time;duration=$stamp-$prior;engines=$engines}|ConvertTo-Json -Depth 5 -Compress))
  }
  $last=$current;$prior=$stamp;$start=$time
  if([IO.File]::Exists($File+'.stop')){break}
  Start-Sleep -Milliseconds $PeriodMs
 }
}finally{$writer.Dispose()}
