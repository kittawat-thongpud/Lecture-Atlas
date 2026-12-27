"""Render readable evidence from the sealed measurements."""
from packet import load,sha
def describe(base,summary):
 rows=summary['rows']; jobs=summary['jobs']
 body=['# C1 · v0.4.49 uniform anchor','',summary['hardware'],'',
  'Synthetic / callbackProxy. Frequencies are headless callback classes derived from calibration before each replay. Input sample rates describe the scripted schedule. No display, pen, optical, power or real-device result can be inferred.',
  '',
  '|Run|Input/s|Class Hz|Jitter p95 ms|p99 ms|Worst interval ms|Estimated missed %|JS heap MiB|Drain ms|',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|']
 for row in rows:
  j=row['jitter']
  body.append(f"|{row['id']}|{row['sampleHz']}|{row['hz']}|{j['p95']:.3f}|{j['p99']:.3f}|{row['frameMs']['max']:.3f}|{row['droppedPct']:.3f}|{row['peakHeapMiB']:.2f}|{row['drainMs']:.3f}|")
 body+=['','Adjacent-interval jitter uses the absolute difference between consecutive intervals. Percentiles cannot capture every stall. Worst intervals and the entire drain remain in the traces. JS heap is sampled every 30 callbacks and excludes native and GPU allocations.',
  '','## Runner time','','|Browser|Shard|Seconds|Headroom to 600 s|Flag|','|---|---|---:|---:|---|']
 for item in jobs:
  sec=item['elapsed']
  body.append(f"|{item['channel']}|{item['job']}|{sec:.3f}|{600-sec:.3f}|{'Near cap' if sec>=540 else 'Within'}|")
 diag=summary['profileOutsideBudget']['elapsed']
 body+=['',f"Measured {summary['minutes']:.3f} runner-minutes across six shards. The separate T1 profile took {diag:.3f} s. Combined {summary['minutes']+diag/60:.3f} runner-minutes against 65. These figures exclude builds, checks and later stages.",
  '','## Integrity','','See [T1 breakdown](t1-legacy-diagnosis.md) and [case definitions](equivalenceMap.json). The raw folder contains the original driver output. Each normalized sample is checked against its captured fields. The CDP profile is separate from the ordinary traces but shared the machine while they ran.','']
 for key,h in summary['probe'].items():body.append(f'- {key} `{h}`')
 body.append('- Equivalence map `'+sha(base/'equivalenceMap.json')+'`')
 (base/'README.md').write_text('\n'.join(body)+'\n','utf8',newline='\n')
