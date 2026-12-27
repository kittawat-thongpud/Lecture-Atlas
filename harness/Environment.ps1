# Dot source in the Prometheus root. Use a separate scratch directory for fresh outputs.
param([Parameter(Mandatory)][string]$Report)
$env:ATLAS_V1=[IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$work=Split-Path -Parent $env:ATLAS_V1
$env:ATLAS_PIN=Join-Path $work 'lecture-board-next'
$env:ATLAS_OLD=Join-Path $work 'atlas-legacy'
$env:ATLAS_REPORT=(Resolve-Path -LiteralPath $Report).Path
$env:ATLAS_PRIOR=Join-Path (Split-Path -Parent $env:ATLAS_REPORT) 'Prometheus-M0-20261225-1522'
$env:PYTHONDONTWRITEBYTECODE='1'
$env:PYTHONIOENCODING='utf-8'
$env:ATLAS_FIXTURES=(Get-Content -LiteralPath "$env:ATLAS_REPORT/G1.json" -Raw | ConvertFrom-Json).fixtures
if((git -C $env:ATLAS_OLD rev-parse HEAD) -ne '6f286dd2cfd67fe4aa838b50b6b74f9e56e70d95'){throw 'Legacy drift'}
