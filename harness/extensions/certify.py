"""Matched, serial, fail-closed plugin certification. One shard = one channel, workload and 3 pairs."""
import hashlib,json,os,sys,time,traceback,subprocess
from pathlib import Path
from statistics import median
here=Path(__file__).resolve().parent
repo=here.parents[1]
sys.path.insert(0,str(here.parent/'uniform'))
os.environ['ATLAS_REPORT']=str(Path(os.environ['ATLAS_FIXTURES']).parent)
os.environ['ATLAS_OLD']='unused'
from qualify import check_view,directory_hash
from workload import fixture_check,schedule
from packet import check_clock,fixtures,hashes,sha,keys
from contract import stats,load,save,summarize,need
from compare import threshold
schema=repo/'docs/vnext-architecture/plugin-platform/plugin-manifest.schema.example.json'
limits={x['key']:x['default'] for x in load(schema)['x-atlas-registry']}
runs=limits['pairedRuns']
assert runs==3 and __debug__
caps={'interFrameJitterMs.p95':'maxJitterDeltaMs','interFrameJitterMs.p99':'maxTailDeltaMs',
      'submitMs.p95':'maxSubmitDeltaMs','walAckMs.p95':'maxAckDeltaMs'}
assert [limits[k] for k in caps.values()]==[.25,.5,.5,5]
def verify(folder,channel,key,arm,*,extensions=()):
 name=channel+'-'+key
 capture=load(folder/(name+'.json'))
 r=capture['raw']
 need(capture['key']==key and capture['arm']==arm,'identity')
 check_clock(r)
 need(r['elapsedUs']>=load(fixtures/(key+'.json'))['activeUs'],'incomplete')
 playback=schedule(key,capture)
 need(not r['errors'] and not r['issues'],'replay error')
 meta=load(fixtures/(key+'.json'))
 evidence=check_view(channel,key,folder,r,meta)
 policy=load(folder/(name+'.policy.json'))
 need(len(policy)==len(r['frames']) and all(x['refreshHz']==240 and x['frameSource']=='callbackProxy' for x in policy),'policy')
 need(r['commits']==meta['commits'],'commit count')
 p=load(folder/(name+'.sidecar.json'))
 need(not p['leases'] and p['disposed']==[True]*3 and not any(p['held'] or []),'retained leases')
 if arm=='candidate':
  need(len(p['parts'])==8 and p['held']==[0]*4,'sidecar coverage')
  for part in p['parts']:
   n=part['total']
   need(not part['loss'] and len(part['completed'] or [])+23*len(part['tail'])==23*n,'trace loss')
  need(p['parts'][0]['total']>=len(policy),'frame trace')
 expected=len(r['arrivals'])+(120 if key=='T1-main' else 0)
 need(expected==p['at']==p['handled']==p['until']==len(p['submitted'])==len(p['arrivals']),'submit coverage')
 submit=[e-b for b,e in zip(p['arrivals'],p['submitted'])]
 extra=evidence['extra']
 wal=extra['wal']
 object_ids=set(extensions)
 need(len(object_ids)==len(extensions) and object_ids.issubset(o['id'] for o in wal),'missing object ACK')
 ink=[o for o in wal if o['id'] not in object_ids]
 need(extra['saved'] and len(ink)==r['commits']+(20 if key=='T1-main' else 0),'missing ACK')
 need(len(set(o['id'] for o in wal))==len(wal) and all(o['rev']==i+1 and o['ack']>=o['dispatch'] for i,o in enumerate(wal)),'receipt mismatch')
 if key=='T1-main':need(r['undo']==10 and len(r['actions'])==20 and capture['state']['canvasRecords']==10000,'undo')
 if key=='T2-0':need(capture['state']['canvasRecords']==10090 and capture['state']['media']==10,'T2 assets')
 if key=='T3-main':
  need(r['pageSteps']==extra['turns']==210 and capture['state']['pdfAnnotations']==20480 and extra['finalPage']==320 and extra['shown']>=201 and extra['evictions']>0 and extra['tilePeak']<=128*1024**2 and max(r['heapMiB'])<=512,'PDF limits')
 if key=='T4-main':
  need(capture['state']['links']==320 and capture['state']['cards']==161 and 0<extra['peakDOM']<=64 and extra['restores']==6 and extra['peakDepth']==2 and extra['route']['id']=='board','routing')
 if key=='T5-main':
  need(r['peers']==extra['checks']==extra['revision']-len(object_ids)==300 and r['duplicates']==30 and r['thumbs']==600 and extra['posters']>=600,'T5 counts')
  b=extra['persistence'];at=0
  need(b['journalMaxWaitMs']==1000 and b['dispatchToAckMs']==[o['ack']-o['dispatch'] for o in wal] and b['consecutiveDispatchGapMs']==[y['dispatch']-x['dispatch'] for x,y in zip(wal,wal[1:])],'T5 trace')
  for f in b['flushes']:
   need(f['count']>0 and f['firstOp']==wal[at]['id'] and f['firstDirty']<=f['issued']<=f['dispatch']==wal[at]['dispatch'] and f['dirtyToDispatchMs']==f['dispatch']-f['firstDirty']<=1000,'flush')
   at+=f['count']
  need(at==len(wal),'T5 coverage')
 m,cuts=stats(r['frames'])
 m.update(peakHeapMiB=max(r['heapMiB']),submitMs=summarize(submit),walAckMs=summarize([x['ack']-x['dispatch'] for x in wal]),
    coreHotElapsedMs=summarize([s['hotElapsedMs'] for s in policy]),leaseDelta=0)
 if extensions:
  m['coreAckMs']=summarize([o['ack']-o['dispatch'] for o in ink])
  m['tapeAckMs']=summarize([o['ack']-o['dispatch'] for o in wal if o['id'] in object_ids])
 return dict(clock=r['observedHz'],metrics=m,excluded=cuts,playback=playback,
   matched=[capture['browser'],capture['os'],capture['observed'],meta['seed'],meta['sampleHz'],meta['assetSha256'],meta['eventsSha256']],
   cpuMs=None,presentMs=None,guestExclusiveMs=None,guestCalls=sum(x['total'] for x in p['parts'][2:]) if p['parts'] else None,
   walOps=len(ink),loss=sum(x['loss'] for x in p['parts']) if p['parts'] else None)
def compare(x,y):
 need(x['matched']==y['matched'] and x['walOps']==y['walOps'],'unmatched control')
 need(y['guestCalls']==0,'guest in core-only run')
 delta={};why=[]
 for key,base in x['metrics'].items():
  cand=y['metrics'][key]
  for field in ['p50','p95','p99','max'] if type(base)==dict else ['']:
   label=key+'.'+field if field else key
   left,right=(base[field],cand[field]) if field else (base,cand)
   bound=threshold(label,left,{'case':{'method':'synthetic'}})
   if label in caps:
    bound=min(left+limits[caps[label]],bound if bound is not None else float('inf'))
   if bound is not None and right>bound:why.append(label)
   delta[label]=right-left
 return {'deltas':delta,'failed':why}
def execute(dest,control,plan):
 sites={'control':control,'candidate':repo}
 commits={k:subprocess.check_output(['git','rev-parse',ref],cwd=repo,text=True).strip() for k,ref in [('control','reforge/v1-prometheus'),('candidate','HEAD')]}
 assert commits['control']=='b0d49844ffd6752dff77e60674f9d7fcbff2605c'
 lock={'clock':hashes(),'fixtures':fixture_check(),'commits':commits,'protocol':'plugin-sidecar/1','matrix':plan,
   'artifact':{arm:directory_hash(v/'build/site')[1] for arm,v in sites.items()},'schema':sha(schema),
   'observers':{p.name:sha(p) for p in [Path(__file__),here/'pair.mjs',here.parent/'uniform/prometheus.mjs',here.parent/'uniform/qualify.py',here.parent/'comparator/compare.py']},
   'hardware':'WAIVED_BY_USER / NOT_TESTED','method':'synthetic','frameSource':'callbackProxy','consent':'no guests','pairs':runs}
 save(dest/'freeze.json',lock)
 ledger=[]
 for channel,key in plan:
  shard=dest/(channel+'-'+key)
  shard.mkdir()
  rows=[];why=[];invalid=[]
  for pair in range(runs):
   order=['control','candidate'] if pair%2==0 else ['candidate','control']
   row={'pair':pair+1,'order':order}
   for arm in order:
    folder=shard/(str(pair+1)+'-'+arm)
    folder.mkdir()
    command=['node',str(here/'pair.mjs'),channel,str(folder),key,arm]
    print(channel,key,pair+1,arm,time.strftime('%H:%M:%S'),flush=True)
    start=time.monotonic()
    try:
     need(directory_hash(sites[arm]/'build/site')[1]==lock['artifact'][arm] and hashes()==lock['clock'],'artifact drift')
     with (folder/'driver.log').open('xb') as log:
      res=subprocess.run(command,cwd=sites[arm],env={**os.environ,'ATLAS_V1':str(sites[arm]),'PROBE_SITE':'candidate'},stdout=log,stderr=subprocess.STDOUT,timeout=600)
     need(res.returncode==0 and time.monotonic()-start<600,'driver failure or wall cap')
     row[arm]=verify(folder,channel,key,arm)
     print('verified',row[arm]['clock'],row[arm]['metrics']['interFrameJitterMs'],flush=True)
    except Exception as e:
     invalid.append([pair+1,arm,str(e),traceback.format_exc(limit=4)])
     print('incomplete',invalid[-1],flush=True)
     break
   if not invalid:
    try:
     diff=compare(row['control'],row['candidate'])
     row.update(diff);why.extend(diff['failed'])
     print('delta',{k:round(diff['deltas'][k],4) for k in caps},diff['failed'],flush=True)
    except Exception as e:invalid.append([pair+1,str(e)])
   rows.append(row)
   save(shard/('pair-'+str(pair+1)+'.json'),row)
   if invalid:break
  code=2 if invalid or len(rows)!=runs else int(bool(why))
  record={'channel':channel,'key':key,'pairs':rows,'failed':why,'invalid':invalid,'exit':code}
  if len(rows)==runs and not invalid:
   record['summary']={k:{'median':median(r['deltas'][k] for r in rows),'worst':max(r['deltas'][k] for r in rows)} for k in rows[0]['deltas']}
  ledger.append(record)
  save(dest/'matrix.json',dict(rows=ledger,exit=code,completed=len(ledger),required=len(plan)))
  if code:return code
 return 0
if __name__=='__main__':
 root=Path(sys.argv[1]);root.mkdir()
 matrix=[(c,key) for key in ['T0-240','T2-0','T0-120','T1-main','T3-main','T4-main','T5-main'] for c in ['msedge','chrome']]
 assert sorted(set(k for c,k in matrix))==sorted(keys)
 sys.exit(execute(root,Path(sys.argv[2]),matrix))
