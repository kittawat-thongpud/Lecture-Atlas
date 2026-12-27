"""Uniform benchmark adapter. Raw measurements remain immutable after collection."""
import sys,json,os,shutil,hashlib
from pathlib import Path
from collections import Counter
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here.parent/'comparator'))
from emit import load,save,digest,enc,emit,explain,attached
from compare import diff
from launch import hashes
V=here.parents[1]; R=Path(os.environ['ATLAS_REPORT']); O=Path(os.environ['ATLAS_OLD'])
fixtures=R/'fixtures'
keys=['T0-120','T0-240','T1-main','T2-0','T3-main','T4-main','T5-main']
channels=['chrome','msedge']
def sha(p):
 with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
CLOCK=load(here/'clock-protocol.json')
def check_clock(raw):
 assert CLOCK['nominalHz']==240 and CLOCK['toleranceHz']==1.0 and CLOCK['clockUs']==5
 assert raw['protocolId']==CLOCK['protocolId'] and raw['hz']==CLOCK['nominalHz']
 assert raw['crossOriginIsolated'] is True and abs(raw['resolution']*1000-CLOCK['clockUs'])<0.001
 times=raw['calibration']
 assert len(times)==CLOCK['calibrationSlots']+1 and times[0]==0
 intervals=[b-a for a,b in zip(times,times[1:])]
 assert min(intervals)>0
 period=sorted(intervals)[len(intervals)//2-1]
 assert abs(period-raw['period'])<1e-6
 slots=[dt for dt in intervals if abs(dt-period)<.1*period]
 observed=1000*len(slots)/sum(slots)
 assert abs(observed-raw['observedHz'])<1e-6 and all(f[1]==CLOCK['nominalHz'] for f in raw['frames'])
 if not abs(raw['observedHz']-CLOCK['nominalHz'])<=CLOCK['toleranceHz']:
  raise ValueError(('clock outside 240 ± 1 Hz',raw['observedHz']))
 return observed
def maps(base):
 cfg=load(R/'baseline/configuration.json')
 config={'profile':'windows','adaptive':'ink-first','performance':'balanced','maxConcurrentAnimatedGifsInViewport':4,
  'viewport':[1280,720],'syntheticInput':'scripted-pen','registry':sha(V/'docs/vnext-architecture/config-schema.example.json')}
 save(base/'configuration.json',cfg);save(base/'candidate-config.json',config)
 eq=load(R/'baseline/equivalenceMap.json')
 eq['units']={'coordinate':'1/1024 document px','pressure':'uint16','tilt':'millidegrees','eventTime':'us','memory':'MiB','duration':'ms'}
 eq['extensionMetrics']={'policy':['throttleMs','pauseMs'],'allocation':['peakSceneBytes']}
 eq['protocolId']=CLOCK['protocolId']
 eq['clockProtocolSha256']=hashes()['clock-protocol.json']
 eq['extensionMetrics']['T5']=dict(scope='Prometheus only',names=CLOCK['extensions']['T5'],
  dirtyToDispatchMs='per flush, journal firstDirty to first writer dispatch',dispatchToAckMs='per operation, writer dispatch to transaction receipt',
  consecutiveDispatchGapMs='per adjacent pair of operation dispatch times')
 eq['requiredCommon']=['frameMs','interFrameJitterMs','legacySpreadMs','activeFrameCount','droppedCount','droppedPct','peakHeapMiB']
 eq.update(probeSha256=hashes()['probe.js'],hostSha256=hashes()['host.mjs'],driverSha256=hashes()['driver.mjs'])
 eq['adapter'].update(clock='COOP/COEP, isolated 5 us performance clock. Fixed nominal 240 Hz for both binaries, independently observed on 480 idle rAF slots, inclusive 1 Hz tolerance. Full drain includes stalls. No claim of physical presentation.',
  profiles='Identical viewport and scripted pointer coordinates, pressure, time schedule and stock document content. Legacy defaults vs stock Prometheus Windows balanced and ink-first. No Legacy v1 memory or adaptive counters.')
 for key in keys+['T0-ink-gate','T2-1','T2-2','T2-3']:
  manifest=load(fixtures/(key+'.json'))
  entry=eq['cases'].setdefault(key,{k:manifest[k] for k in ('assetSha256','eventsSha256','seed','semanticSha256','sampleHz')})
  entry.update(workloadClass='common' if key in keys else 'extension')
  entry['configs']={v:digest(enc(config)) for v in ['1.0.0-dev.1','1.0.0-dev.2','1.0.0-dev.3','1.0.0-rc.1']}
  if key in keys:entry['configs']['0.4.49']=digest(enc(cfg))
 save(base/'equivalenceMap.json',eq)
 shutil.copyfile(R/'baseline/rules.json',base/'rules.json')
def envelope(base,channel,key,app,folder,config,phase):
 name=channel+'-'+key;file=folder/(name+'.json')
 r=load(file);raw=r['raw'];meta=load(fixtures/(key+'.json'))
 check_clock(raw)
 assert r['key']==key and raw['crossOriginIsolated'] and round(raw['resolution']*1000)==5,name
 assert raw['elapsedUs']>=meta['activeUs'] and raw['dispatched']==raw['planCount'] and not raw['errors'] and not raw['issues'],(name,raw['dispatched'],raw['planCount'],raw['issues'],raw['errors'][:3])
 assert raw['commits']==meta['commits'] and all(row[3] for row in raw['arrivals']),name
 if key=='T1-main':assert raw['undo']==10 and len(raw['actions'])==20 and r['state']['canvasRecords']==10000
 if key=='T3-main':assert raw['pageSteps']==210 and r['state']['pdfAnnotations']==20480
 if key=='T4-main':assert r['state']['links']==320 and r['state']['cards']==161
 if key=='T5-main':assert raw['peers']==300 and raw['duplicates']==30 and raw['thumbs']==600
 if key.startswith('T2'):assert r['state']['canvasRecords']==10090 and r['state']['media']==10
 obs=r['observed']
 dev=dict(alias=channel,model='headless isolated 5us',platform='windows',os=r['os'],webview=channel+' '+r['browser'],gpuDriver=None,pen='synthetic',firmware=None,resolutionPx=obs['screen'],viewportCssPx=[1280,720],dpr=obs['devicePixelRatio'],requestedHz=raw['hz'],observedHz=raw['observedHz'],powerMode=None)
 assert load(folder/'freeze.json')==hashes()
 raw.update(hostSha256=hashes()['host.mjs'],physicalHardware='WAIVED_BY_USER',physicalStatus='NOT_TESTED')
 if phase!='C1':
  log=load(folder/(name+'.policy.json'))
  assert log and len(log)==len(raw['frames'])
  assert all(e['refreshHz']==CLOCK['nominalHz'] for e in log)
  assert abs(dev['observedHz']-dev['requestedHz'])<=1,(name,'different measured clock class',dev['requestedHz'],dev['observedHz'])
 ident=phase+'-'+name
 rec=emit(base,meta,raw,dev,app,sha(folder/'freeze.json'),config,ident,r['utc'])
 rec['evidence']['samples'][0]['endUs']=raw['elapsedUs']
 rec['evidence']['trace'][0]['endUs']=raw['elapsedUs']
 rec['case']['workloadClass']='common' if key in keys else 'extension'
 rec['comparison']['reasons']=['Synthetic callback-only clock. Physical hardware, optical, battery, thermal and vendor firmware WAIVED_BY_USER / NOT_TESTED.']
 m=rec['metrics']
 if phase!='C1':
  rec.update(milestone=phase,baselineId='C1-'+name if key in keys else None)
  rec['gate']['outcome']='pass'
  policy=load(folder/(name+'.policy.json'))
  policyPath=base/(ident+'.policy.json');save(policyPath,policy)
  rec['evidence']['samples'].append(attached(base,policyPath,'policy',raw['elapsedUs']))
  for k in ('throttleMs','pauseMs'):m[k]=sum(e[k] for e in policy)
  if key.startswith('T2'):
   ledger=load(folder/(name+'.alloc.json'));f=base/(ident+'.alloc.json')
   rec['allocationTraceSha256']=save(f,ledger['events'])
   rec['evidence']['trace'].append(attached(base,f,'allocation',raw['elapsedUs']))
   m['peakSceneBytes']=ledger['peak']
  explain(rec)
 save(base/(ident+'.run.json'),rec)
 return dict(id=name,hz=raw['hz'],sampleHz=meta['sampleHz'],frameMs=m['frameMs'],jitter=m['interFrameJitterMs'],peakHeapMiB=m['peakHeapMiB'],droppedPct=m['droppedPct'],
  dispatched=raw['dispatched'],drainMs=raw['drainUs']/1000,seeded=r['state'],sha256=sha(file))
def diagnosis(folder,base,rows):
 cpu=load(folder/'chrome-cpu.json')
 raw=load(folder/'chrome-T1-main.json')['raw']
 nodes={x['id']:x for x in cpu['nodes']}
 parent={child:n['id'] for n in nodes.values() for child in n.get('children',[])}
 samples=Counter(cpu['samples']);totals=Counter();leaf=Counter();hits=Counter()
 for i,num in samples.items():
  stack=[nodes[i]['callFrame']['functionName'] or '<anonymous>']
  for _ in range(1024):
   if i not in parent:break
   i=parent[i];stack.append(nodes[i]['callFrame']['functionName'])
  leaf[stack[0]]+=num
  if 'getImageData' in stack:label='readback'
  elif any(n in stack for n in ['segmentEraserParts','crossingPosition','clipInkPath','remainingInkParts','inkEdges']):label='intersection and clipping'
  elif 'probeEraseHit' in stack:label='probe including paint and pixel scan'
  elif 'redrawInk' in stack or 'redraw' in stack:label='redraw stack'
  elif 'eraseInk' in stack or 'createEraser' in stack:label='other eraser'
  elif stack[0].startswith('('):label=stack[0]
  else:label='other JS and browser work'
  totals[label]+=num
  for fn in set(stack):
   if fn:hits[fn]+=num
 assert len(samples)>10 and len(raw['actions'])==20
 result={'sampleCount':len(cpu['samples']),'exclusiveGroups':dict(totals),'topSelf':leaf.most_common(30),'topInclusive':hits.most_common(40),'actions':raw['actions']}
 save(base/'profile-summary.json',result)
 body=['# T1 · Legacy dense eraser','',
  'Synthetic / callbackProxy · Physical Windows and Android, optical, battery, thermal and firmware WAIVED_BY_USER / NOT_TESTED.',
  '','Separate Chrome main-thread CDP sampling profile, nominal 2 ms interval. This profile ran concurrently with benchmark collection and is excluded from the comparison. Counts below are exclusive by stack attribution in the complete profiled run, including idle and GC. A sample fraction is not an elapsed-time attribution or GPU measurement.','',
  '|Stack group|Samples|Share|','|---|---:|---:|']
 for name,n in totals.most_common():body.append(f'|{name}|{n}|{100*n/len(cpu["samples"]):.2f}%|')
 body+=['','|Browser|Worst interval (ms)|Inside 10 erase dispatches (ms)|Undo dispatch (ms)|Max scheduled action lag (ms)|Drain after 60 s (ms)|','|---|---:|---:|---:|---:|---:|']
 for row in rows:
  if 'T1-' not in row['id']:continue
  actions=load(base/'raw'/(row['id']+'.json'))['raw']['actions']
  spans=[sum(e-b for op,w,b,e in actions if op==kind)/1000 for kind in ('erase','undo')]
  body.append(f"|{row['id']}|{row['frameMs']['max']:.3f}|{spans[0]:.3f}|{spans[1]:.3f}|{max(b-w for op,w,b,e in actions)/1000:.3f}|{row['drainMs']:.3f}|")
 body+=['','The input driver delivers at most 240 due events per callback. The action lag includes waiting behind previous synchronous handlers. Adding that lag to the handler totals would count the same delay twice. The uninstrumented clocks in raw/ include every post-window callback until drain.','',
  f"The fresh profile uses the default point tool (web/canvas.js:5552). The driver selects erase without switching modes. Sampled intersection/clipping stacks: {totals['intersection and clipping']}. Readback and repeated redraw dominate the active samples. Point mode retains a stroke mask on first hit and bypasses repeat pixel probes for that stroke within the sweep.",
  'Legacy web/canvas.js lines 4599–4624 scan eraser.items for each sweep. Only in segment mode, lines 4560–4582 filter the full list again per hit and cross each target edge with overlapping candidate edges. In the dense overlap limit this grows quadratically in stroke count and multiplies by the edge products. This single fixture cannot establish an empirical asymptotic exponent.',
  'Lines 4461–4480 allocate or reset the probe canvas, paint and read pixels before the alpha scan. Native readback that the V8 sampler cannot distinguish stays charged to its nearest visible caller. Lines 4625–4631 schedule preview redraw. Samples do not measure separate GPU work.','',
  'Use spatial candidates, local intersection cuts and sparse inverse deltas. Preserve original stroke order and hash the restored source after each Undo. Compare under this same probe. The earlier 92.220 s Chrome and 53.463 s Edge gaps remain historical diagnostics only.','',
  'See profile-summary.json for the inclusive named call stacks and raw actions, and profile/chrome-cpu.json for the complete profile.']
 (base/'t1-legacy-diagnosis.md').write_text('\n'.join(body)+'\n','utf8')
