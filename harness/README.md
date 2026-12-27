# Reproducing the local measurements

Use the sibling worktrees described in M0-runbook, pinned stock assets and Windows PowerShell 7.4+. Treat each gate packet as immutable. The active run includes its own dependency locks and an offline git bundle of Legacy. Do not install, switch branches or edit files inside Legacy. The adapter serves files on a random loopback port to fresh private contexts. Its storage calls are fixture setup in a test browser.

```powershell
# From atlas-prometheus. Supply the report folder in the handoff.
. ./harness/Environment.ps1 -Report $report
# Only in a fresh development environment
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r harness/requirements.lock
npm.cmd ci --prefix harness
# Non-overwriting verification
$review = Join-Path $PWD ('build/review-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $review | Out-Null
.venv/Scripts/python.exe harness/fixtures/generate.py "$review/fixtures"
Get-FileHash "$review/fixtures/manifest.json"
.venv/Scripts/python.exe harness/comparator/compare.py "$report/baseline" --out "$review/check"
# Pairing requires matching frozen maps, clock classes and probe digests
# .venv/Scripts/python.exe harness/comparator/compare.py "$report/baseline" $candidate --out "$review/pair"
```

Exit 0 means contract complete and no failing comparisons in scope. A single folder verifies a recorded baseline. Exit 1 means a verified failure, exit 2 means incomplete or incomparable evidence. Never promote on 2. Check gate-specific coverage separately. The adapter uses a SHA of sorted Legacy web file hashes and a harness source digest because the orphan has no commit. No GitHub runner or display timings are inferred from local elapsed time.

## Isolated replay

Use the exact installed browser builds recorded in the envelopes for comparisons. Use a writable scratch folder, keeping ATLAS_FIXTURES at the immutable generated files. Prerequisites include local Chrome and Edge channels. Run one process per channel, in parallel, with jobs serial inside each process. Raw timing captures in the original report preserve delivery issues. For a fresh baseline, apply the bounded late-input driver to whole shards. The driver locks the original input schedule and includes the trailing callback, then fails if it cannot drain within its cap. A probe hash change is a new anchor.

```powershell
$env:ATLAS_REPORT = $review
New-Item -ItemType Directory "$review/capture","$review/archives" | Out-Null
Copy-Item "$report/G1.json","$report/G2.json" -Destination $review
Copy-Item "$report/capture/freeze.json" -Destination "$review/capture"
$adapter = './harness/adapters/legacy-v049'
node "$adapter/runner.mjs" chrome "$review/archives" archives
.venv/Scripts/python.exe "$adapter/drain.py" chrome:0 msedge:0
foreach($job in '1','2','leak'){
  'chrome','msedge' | ForEach-Object -Parallel {
    node "$using:adapter/runner.mjs" $_ "$using:review/capture" $using:job
    if($LASTEXITCODE){throw 'Replay failed'}
  } -ThrottleLimit 2
}
. ./harness/Environment.ps1 -Report $report
```

Do not merge retries with initial data by timestamp. Preserve channel, job, code version and initial cost. Validate complete dispatch and the content counts before including a run. The ceiling for each complete shard is 600 seconds. Results measure scheduled input delivery and callback gaps. An injected pointer-up count does not establish that pixels appeared, a document was saved, or undo restored a particular state. T4 traversal and T5 peer responses are scripted as detailed in the equivalence map. The leak probe samples browser counters at cycles 0, 10, 20 and 30 after drain and explicit GC. Deltas are observations for this scenario only.
