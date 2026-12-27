"""Synthetic fixed-240 OFF/ON certification. Reuses the full workload verifier and comparator ceilings."""
from pathlib import Path
import os,sys,time,json,subprocess,traceback,statistics
import certify as c
from contract import load,need,summarize
from compare import threshold
root=c.repo
def save(path,x):
 tmp=path.with_suffix('.tmp')
 tmp.write_text(json.dumps(x,indent=2),encoding='utf8')
 os.replace(tmp,path)
def metrics(folder,ch,key,arm,pilot):
 tag=ch+'-'+key
 read=lambda suffix:load(folder/(tag+'.'+suffix+'.json'))
 a=read('pilot');closed=read('released')
 objects=a['tapeIds']
 need((pilot in ('tape','trio') and arm=='candidate')==bool(objects)==a['mask'],'Tape durable workload')
 need(len(objects)==a['covers'],'missing covers')
 data=c.verify(folder,ch,key,arm,extensions=objects)
 need(data['loss']==0 and not any(closed.values()),'unreleased leases or trace loss')
 on=arm=='candidate'
 need(a['on']==on and a['pilot']==pilot and a['frames']>0,'pilot identity')
 need(a['rpcHot']==0 and a['live']==len(a['grants'])*int(on),'Hot guest or activation mismatch')
 need(a['inputs']==len(a['triggerMs']) and a['inputs']>0,'no input')
 if pilot=='laser':
  need(a['completed']==(a['strokes']+1)//2*int(on) and a['overlays']==on,'no overlay work')
  need(a['activationCalls']==a['totalCalls']==data['guestCalls']==3*int(on),'non-activation guest work')
 if pilot=='tape':
  need(a['completed']==(a['strokes']+1)//2*int(on) and not a['overlays'],'mask path')
  need(a['activationCalls']==a['totalCalls']==data['guestCalls']==4*int(on),'non-activation guest work')
 if pilot=='focus':
  need(not a['completed'] and not a['overlays'] and not objects,'unexpected mutation')
  need(a['timer']==on and a['widgets']==int(on) and len(a['grants'])==2,'timer and widget')
  need(a['totalCalls']==data['guestCalls']==8*int(on),'activation or runtime RPC drift')
  if on:need(a['elapsed']>0 and a['slots']==1,'HUD did not advance')
 if pilot=='trio':
  need(len(a['grants'])==c.limits['maxActivePlugins']==4 and a['live']==4*int(on),'trio capacity')
  need(a['timer']==a['overlays']==on and a['widgets']==int(on)<=c.limits['maxHtmlRpcSessions'],'presentation')
  need(a['totalCalls']==data['guestCalls']==15*int(on),'unexpected guest work')
  need(a['completed']==a['strokes']*int(on) and a['laserStrokes']==(a['strokes']+1)//2*int(on)
       and a['tapeStrokes']==a['strokes']//2*int(on),'route coverage')
  if on:need(a['elapsed']>0 and a['slots']==2,'combined HUD')
  need(len(a['laserTimes'])+len(a['tapeTimes'])==a['inputs'],'trigger attribution')
  for tool in ('laser','tape'):a[tool+'Trigger']=summarize(a.pop(tool+'Times'))
 parts=read('sidecar')['parts']
 costs={}
 for i,s in enumerate(parts):
  # Full compact export consists of column-major capacity blocks, then the exact tail.
  q=s['completed'] or [];n=s['capacity'];elapsed=[]
  for j in range(0,len(q),23*n):
   elapsed.extend((q[j+14*n+k]-q[j+13*n+k])/1000 for k in range(n))
  elapsed.extend(x['elapsedMs'] for x in s['tail'])
  need(len(elapsed)==s['total'],'span loss')
  costs[['core','storage','guest0','guest1','guest2','guest3','guest4','guest5'][i]]=dict(count=len(elapsed),elapsed=summarize(elapsed) if elapsed else None,cpu=None)
 a['triggerElapsed']=summarize(a.pop('triggerMs'))
 data.update(pilot=a,sources=costs)
 return data
def compare(a,b):
 need(a['matched']==b['matched'] and a['walOps']==b['walOps'],'matched metadata and core WAL')
 need(a['pilot']['inputs']==b['pilot']['inputs'] and a['pilot']['strokes']==b['pilot']['strokes'],'unmatched trigger counts')
 need(a['pilot']['totalCalls']==0 and b['pilot']['activationCalls']>0,'guest proof')
 delta={};bad=[]
 for k,x in a['metrics'].items():
  y=b['metrics'][k]
  for f in ['p50','p95','p99','max'] if isinstance(x,dict) else ['']:
   l,r=(x[f],y[f]) if f else (x,y)
   label=k+'.'+f if f else k
   upper=threshold(label,l,{'case':{'method':'synthetic'}})
   if label in c.caps:upper=min(l+c.limits[c.caps[label]],upper if upper is not None else float('inf'))
   if upper is not None and r>upper:bad.append(label)
   delta[label]=r-l
 for key in ('coreAckMs','tapeAckMs'):
  if key not in b['metrics']:continue
  base=a['metrics']['walAckMs']['p95']
  label=key+'.p95'
  delta[label]=b['metrics'][key]['p95']-base
  if delta[label]>c.limits['maxAckDeltaMs']:bad.append(label)
 for k,x in a['sources'].items():
  y=b['sources'][k]
  delta[k+'.count']=y['count']-x['count']
  for f in ('p50','p95','p99'):
   delta[k+'.'+f]=y['elapsed'][f]-x['elapsed'][f] if x['elapsed'] and y['elapsed'] else None
 return dict(deltas=delta,failed=bad)
def run(dest,pilot,prior=None):
 keys={'laser':['T0-240','T0-120','T1-main','T2-0'],'tape':['T0-240','T0-120','T1-main','T2-0','T5-main'],
       'focus':['T0-240','T0-120','T1-main','T2-0','T5-main'],'trio':list(c.keys)}[pilot]
 plan=[[ch,k] for k in keys for ch in ['chrome','msedge']]
 def digest():return c.directory_hash(root/'build/site')[1]
 def pins():return {f.name:c.sha(f) for f in [Path(__file__),c.here/'pair.mjs',c.here/'pilot-observer.mjs',Path(c.__file__),c.schema,root/'harness/comparator/compare.py']}
 artifact=digest()
 frozen=dict(artifact=dict(control=artifact,candidate=artifact),clock=c.hashes(),consent=pilot,protocol='pilot-observer/1',pairs=c.runs,
             method='synthetic',hardware='WAIVED_BY_USER / NOT_TESTED',source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),
             fixtures=c.fixture_check(),matrix=plan,drivers=pins(),release=load(root/'atlas-release.json'))
 dest.mkdir()
 save(dest/'freeze.json',frozen)
 previous={}
 if prior:
  need(frozen==load(prior/'freeze.json'),'frozen retry')
  previous={x['channel']+'-'+x['key']:x for x in load(prior/'matrix.json')['rows'] if not x['exit']}
 rows=[];result=0
 for ch,key in plan:
  tag=ch+'-'+key
  if tag in previous:
   old=previous[tag]
   for x in old['pairs']:
    for role in x['order']:
     verify=metrics(dest.parent/old['source']/tag/(str(x['pair'])+'-'+role),ch,key,role,pilot)
     need(json.loads(json.dumps(verify))==x[role],'revalidation')
    need(not compare(x['control'],x['candidate'])['failed'],'threshold drift')
   rows.append(old)
  else:
   folder=dest/tag;folder.mkdir()
   pairs=[];failed=[];invalid=[]
   for i in range(1,c.runs+1):
    order=['control','candidate'] if i%2 else ['candidate','control']
    row=dict(pair=i,order=order)
    for arm in order:
     p=folder/(str(i)+'-'+arm);p.mkdir()
     print(pilot,tag,i,arm,time.strftime('%H:%M:%S'),flush=True)
     try:
      need(digest()==artifact and pins()==frozen['drivers'] and c.hashes()==frozen['clock'],'drift')
      start=time.monotonic()
      with (p/'driver.log').open('xb') as log:
       proc=subprocess.run(['node',str(c.here/'pair.mjs'),ch,str(p),key,arm,pilot],cwd=root,env=dict(os.environ,ATLAS_V1=str(root),PROBE_SITE='candidate'),stdout=log,stderr=subprocess.STDOUT,timeout=600)
      need(not proc.returncode and time.monotonic()-start<600,'driver or wall cap')
      row[arm]=metrics(p,ch,key,arm,pilot)
     except Exception as e:
      invalid.append([i,arm,str(e),traceback.format_exc(limit=4)]);break
    if not invalid:
     try:
      row.update(compare(row['control'],row['candidate']));failed+=row['failed']
      print('delta', {k:round(row['deltas'][k],4) for k in c.caps},row['failed'],flush=True)
     except Exception as e:invalid.append([i,'comparison',str(e),traceback.format_exc(limit=4)])
    pairs.append(row)
    save(folder/f'pair-{i}.json',row)
    if invalid:break
   code=2 if invalid or len(pairs)!=c.runs else int(bool(failed))
   record=dict(channel=ch,key=key,pairs=pairs,failed=failed,invalid=invalid,exit=code,source=dest.name)
   rows.append(record)
   if invalid:print('incomplete',invalid,flush=True)
  result=max(result,rows[-1]['exit'])
  print('completed',tag,rows[-1]['exit'],flush=True)
  save(dest/'matrix.json',dict(rows=rows,exit=result if len(rows)==len(plan) or result==2 else None,completed=len(rows),required=len(plan),passed=sum(s['exit']==0 for s in rows)))
  if result==2:break
 return result
if __name__=='__main__':sys.exit(run(Path(sys.argv[1]),sys.argv[2],Path(sys.argv[3]) if len(sys.argv)>3 else None))
