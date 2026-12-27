"""Generate matching operator and machine-readable summaries. No unlock or publishing actions."""
from gate import *
def publish(checkpoints,g,stats,log):
    p=g['proof'];timing=stats['timing'];policy=p['policy']
    labels=[
        'Pinned Legacy, offline bundle and 10 byte-matched design documents',
        '70 files, 16 variants, two generations and a fresh G8 reproduction',
        f"{p['comparator']} checks including CLI exits 0/1/2",
        f"14 validated synthetic traces, 7 verified .atlas archives, 2 × 30 cycles",
        'Hardware incomplete. Stock kit ready. No authorized tablet or synchronized optical run',
        'Manifest and target projection checks, strict TS and architecture fixtures',
        '220 knobs, 7 levels, 10 semantic faults, reference resolver and pending drain',
        f"{p['tests']} tests, 2,592 policy cases twice and no retained test scopes",
        'Verified pins, fixtures, replay hashes, kernel and source archive. Stop before M2']
    end=dict(gate='G8',status='RECOVERED' if g['retries'] else 'GO',exit_code=0,retries=g['retries'])
    gates=[dict(gate=c['gate'],status=c['status'],exit_code=c['exit_code'],retries=c['retries'],proof=labels[i],
        evidence=c['gate']+'.json') for i,c in enumerate(checkpoints+[end])]
    ledger=dict(status={'M0-Auto':'GO','M0-Hardware':'INCOMPLETE','hardwareExit':2,'M1-Provisional':'GO','PROMOTION_LOCK':LOCK,'M2':'BLOCKED'},
      release=read(V/'atlas-release.json'),gitPin=PIN,gates=gates,decisions=log,
      limits=dict(gates=9,recoveryPerGate=2,totalRecovery=8,patchFiles=12),recoveryUsed=len(log),
      contract=checkpoints[1]['proof'],synthetic=stats,hardware=checkpoints[4]['proof'],verification=p)
    write(R/'ledger.json',ledger)
    lines=['# Lecture Atlas Prometheus · G8 handoff','',
      '**M0-Auto GO · M0-Hardware INCOMPLETE (exit 2) · M1-Provisional GO**','',
      '`PROMOTION_LOCK = M0_HARDWARE_PENDING`. Stop before M2. User and Gemini review and completed physical M0 evidence are required. No M2 files, publication, push or commit.','',
      '|Gate|Status|Exit|Retries|Key proof|','|---|---|---:|---:|---|']
    for c in gates:lines.append(f"|[{c['gate']}]({c['evidence']})|{c['status']}|{c['exit_code']}|{c['retries']}|{c['proof']}|")
    lines+=[f"\n## Independent recovery decisions · {len(log)}/8\n",
      'Each [decision](recovery-decisions.json) points to the original packet. G4 used one rerun. The hardware exception used a separate decision and no further rerun.','',
      '|Gate|Classification|Cause and action|Outcome|','|---|---|---|']
    for d in log:
        result=d['rerun']
        outcome=(result['status']+' · '+str(result['exit_code'])) if isinstance(result,dict) else 'Deferred · 2'
        lines.append(f"|[{d['gate']}]({d['packet']})|{d['classification']}|{d['rootCause']} {d['appliedFix']}|{outcome}|")
    lines+=['','## Synthetic baseline and budget','',
      'Local Windows shared host, headless Chrome and Edge, instrumented Legacy web tree. Channels and some retries overlapped. Scheduled inputs span 60 s, with extra time for late dispatch on the drain probe. The clock is a calibrated callback proxy. Neither its frequency nor its inferred missing slots measure physical presentation or pen latency.','',
      '|Browser|T0 + T1 (s)|T2 + T3 (s)|T4 + T5 (s)|Leak (s)|','|---|---:|---:|---:|---:|']
    for ch in ['chrome','msedge']:
        lines.append('|'+ch+'|'+''.join(f"{j['wallSeconds']:.2f}|" for j in timing['jobs'] if j['channel']==ch))
    lines+=['',f"Accepted browser jobs took {timing['runnerMinutes']:.3f} runner-minutes. Including discarded attempts, browser cost was {timing['allAttemptsMinutes']:.3f} runner-minutes. Initial concurrent wall time was {timing['initialWallSeconds']:.2f} s. Individual shard ceiling was 600 s. The replay matrix took {policy['wallMs']:.1f} ms in G8. Counting the entire {p['seconds']['test']:.3f} s Node test process for the policy job gives {p['softwareAndBenchmarkMinutes']:.3f}/65 runner-minutes. This is a local estimate for CI, with no hosted Actions run.",'',
      '|Trace|Clock Hz|p95 jitter ms|p99 jitter ms|Worst interval ms|Peak heap MiB|Probe|','|---|---:|---:|---:|---:|---:|---|']
    for row in stats['rows']:
        j=row['interFrameJitterMs']
        lines.append(f"|{row['id']}|{row['proxyHz']}|{j['p95']:.3f}|{j['p99']:.3f}|{row['frameMs']['max']:.3f}|{row['peakHeapMiB']:.2f}|{row['source']}|")
    lines+=['','**Primary risk for review** — Dense T1 erasures produced the largest callback gaps. The final runs delivered all 8,420 events per browser, including late delivery. Chrome needed 84.965 s beyond the scheduled minute and Edge needed 50.736 s. These are observed stalls during scripted work. The test does not isolate the cause inside Legacy or establish how a real tablet would perform. T2 also showed multi-second gaps. Preserve worst-case intervals alongside percentiles.','',
       'Each browser returned to its initial DOM, listener and worker counts after 30 Canvas cycles. Heap deltas were '+', '.join(f"{k} {v['heap']:+,} bytes" for k,v in stats['leakDeltas'].items())+'. This observation does not establish long-session stability.','',
       'The [adapter map](baseline/equivalenceMap.json) records limitations. T4 shares four source documents and scripts traversal. T5 simulates a peer. Instrumented, drained and cross-origin-isolated probes have separate hashes. Use matching profiles for comparisons. Review the anchors before adopting them for regression limits. [Raw index](synthetic-files.json) · [Complete metrics](synthetic-summary.json) · [Archive hashes](baseline/sample-index.json).','',
       '## Reproducibility','',
       f"Legacy `{PIN}`. [Bundle](atlas-legacy.bundle) SHA-256 `{checkpoints[0]['bundle']}`.",
       f"Fixture manifest SHA-256 `{checkpoints[1]['proof']['manifestSHA256']}`.",
       f"Policy replay SHA-256 `{policy['digest']}`.",
       f"[Uncommitted orphan source snapshot](prometheus-source.zip) SHA-256 `{p['sourceSha256']}`. [Individual file hashes](source-sha256.json).",
       'The manifest generates version and identity inputs for later builds. No v1 apps were packaged. The hardware kit uses verified stock v0.4.49 binaries. The handle test checks the read implementation and 14,400 sample ticks. It is not an on-device allocation profile.','']
    (R/'GATE-LEDGER.md').write_text('\n'.join(lines)+'\n[Physical capture steps and decision](USER-GEMINI-HANDOFF.md#hardware-action-packet)\n','utf8')
    kit=r"""
## Hardware action packet

Windows PowerShell 7.4+ on the dedicated test machine. Use an elevated terminal for WPR only. The [inventory](hardware/audit.json) found an interactive Windows session and WebView2 processes, zero authorized devices and zero supplied optical files. This does not verify any 120 Hz run. See [stock digests](hardware/provenance.json). Follow the full kit checklist in `harness/hardware-kit/README.md`. Keep all new evidence separate from this report.

```powershell
Set-Location -LiteralPath '@V@'
$report = '@R@'
. ./harness/Environment.ps1 -Report $report
$packet = Join-Path $report 'hardware'
$capture = Join-Path (Split-Path -Parent $report) ('M0-physical-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $capture | Out-Null
$kit = './harness/hardware-kit/Capture.ps1'
& $kit Audit $packet $capture
npm.cmd run check
.venv/Scripts/python.exe harness/comparator/compare.py "$report/baseline" --out "$capture/synthetic-review"
```

### Windows

Record the selected display mode and verify actual 120 Hz presents. Launch the stock ZIP only from this isolated session, confirm the identity file, and check that changes stay in the sandbox. Run WPR only if no unrelated recording is active. Use the separate marker monitor while filming.

```powershell
$win = Join-Path $capture 'win01'
& $kit Windows $packet $win
Get-Content "$win/identity.json"
wpr.exe -status
# When idle
wpr.exe -start GeneralProfile -start GPU -filemode
& $kit Marker $packet $win -Edge Start
# Perform the chosen 05 workload with optical capture running
& $kit Marker $packet $win -Edge End
wpr.exe -stop "$win/trace.etl"
```

### Physical Android tablet

Use an empty dedicated test profile with restore disabled. Confirm USB debugging authorization, stylus pairing, actual refresh and the package/provider checks. Run Perfetto in another terminal using the same serial and the SDK's adb. Use a fresh remote path each time. Verify the device has the FrameTimeline data source and inspect for trace loss. Never install over an existing profile.

```powershell
$sdk = $env:ANDROID_HOME ?? "$env:LOCALAPPDATA/LectureBoard/android-toolchain/sdk"
$adb = "$sdk/platform-tools/adb.exe"
& $adb devices -l
$serial = Read-Host 'Dedicated physical tablet serial'
$pad = Join-Path $capture 'pad01'
& $kit Android $packet $pad -Serial $serial -FreshTestTablet
& $adb -s $serial shell perfetto --query | Select-String 'frametimeline'
$remote = '/data/misc/perfetto-traces/atlas-'+[guid]::NewGuid().ToString('N')+'.pftrace'
$cfg = @'
buffers { size_kb: 131072 fill_policy: RING_BUFFER }
duration_ms: 90000
data_sources { config { name: "android.surfaceflinger.frametimeline" } }
data_sources { config { name: "linux.ftrace" ftrace_config {
  ftrace_events: "sched/sched_switch"
  ftrace_events: "sched/sched_wakeup"
  atrace_categories: "gfx"
  atrace_categories: "input"
  atrace_apps: "com.lectureboard.workspace"
} } }
__PS_END__
$cfg | & $adb -s $serial shell perfetto --background-wait --txt -c - -o $remote
& $kit Marker $packet $pad -Serial $serial -Edge Start
# Perform the selected 60 s workload
& $kit Marker $packet $pad -Serial $serial -Edge End
# After the full 90 s trace completes
& $adb -s $serial pull $remote "$pad/trace.pftrace"
```

### Optical and approval

1. Use an external camera at 480 fps or higher with the tip, its contact point, visible ink and marker in frame. Capture start and end flashes. Preserve original frames and record contact and first ink indices. Use frame difference × 1000 / measured FPS. Include scan direction, exposure and uncertainty of at least one camera period. Repeat ambiguous trials. Terminal timestamps and device uptime provide alignment clues only.
2. Apply 05 §§1–4 and runbook E/F per target. Retain five cold and five warm runs after two warm-ups per applicable group, at least 1,000 active frames per case and 300 optical contacts per decision group. Record temperature, power, display, driver and device metadata. Adapt capture duration to the workload, including separate T6 fault and continuous tests. Collect stock and probe runs separately.
3. Copy raw evidence, clock logs and §4 envelopes into their sessions. Convert ETW, Perfetto and video observations with a reviewed extraction procedure. Manual review is required for contact identification, trace coverage and profile isolation. The launcher and comparator do not extract them automatically. Close test instances before sealing.

```powershell
& $kit Seal $packet $win
& $kit Seal $packet $pad
# Each directory requires its own rules, equivalence map and evidence attachments
foreach ($run in @($win,$pad)) {
  foreach ($method in 'host-trace','optical') {
    .venv/Scripts/python.exe harness/comparator/compare.py "$run/$method" --out "$capture/review-$(Split-Path $run -Leaf)-$method"
    if ($LASTEXITCODE) { throw 'Stop for evidence review' }
  }
}
```

**Decision required** — User and Gemini should review the synthetic anchor limitations and dense eraser stalls, check the physical packet and approve completed M0 Hardware explicitly. Exit 2 remains in force until then. A software pass cannot remove the lock. No M2 implementation has started.
"""
    kit=kit.replace('__PS_END__',"'@").replace('@V@',str(V).replace("'","''")).replace('@R@',str(R).replace("'","''"))
    (R/'USER-GEMINI-HANDOFF.md').write_text('\n'.join(lines)+kit,'utf8')
    assert read(R/'ledger.json')['status']['M2']=='BLOCKED'
    for name in ['GATE-LEDGER.md','USER-GEMINI-HANDOFF.md']:
        text=(R/name).read_text('utf8')
        assert LOCK in text and text.count('```')%2==0 and '|[G8]' in text
