"""Paired synthetic gate. Missing rows, inconsistent clocks or an unsealed source fail closed."""
from packet import *
from workload import fixture_check,schedule
from audit import audit
import subprocess,traceback
from contract import validate,stats
def directory_hash(site):
 files={f.relative_to(site).as_posix():sha(f) for f in site.rglob('*') if f.is_file()}
 assert 'index.html' in files and 'L5/view.js' in files
 return files,digest(enc(files))

def check_view(channel,key,folder,raw,meta):
 name=channel+'-'+key
 detail=load(folder/(name+'.view.json'));m=detail['metrics']
 state=load(folder/(name+'.closed.json'))
 assert state==dict(depth=0,resources=0,remaining=0),state
 assert not detail['errors'] and m['queue']==0 and m['commits']==meta['commits'],(detail['errors'][:4],m)
 assert load(folder/(name+'.alignment.json'))['meanErrorMs']<1000/raw['observedHz'],'callback alignment'
 final=detail['finalStats'];initial=detail['seedStats']
 if key.startswith(('T0','T1','T2')):
  assert final['count']==initial['count']+meta['commits'],(initial,final,m)
 if key=='T1-main':
  actions=detail['events']
  assert initial['count']==10000 and len(actions)==20 and m['undos']==10,detail
  for i in range(0,len(actions),2):
   a,b=actions[i:i+2]
   assert a['kind']=='erase' and b['kind']=='undo' and a['affected']==b['affected']>0 and b['inverted'],(a,b)
   assert len(b['hashes']['after'])==64 and b['hashes']['before']==b['hashes']['after'],(i,b)
 if key.startswith('T2'):
  assert initial['count']==10000 and initial['renders']==final['renders']>0,(initial,final)
  assert m['leases']==4 and m['frames']>0 and 0<m['peak']<=128*1024**2
  assets=detail['assets']
  assert len(assets)==10 and sum(a['id'].endswith('.png') and a['reduced'] and a['width']*a['height']*4<32*1024**2 for a in assets)==4
  trace=load(folder/(name+'.alloc.json'))
  assert trace['peak']==m['peak']
  assert set(e['stage'] for e in trace['events'])=={'source','decodedCPU','transfer','staging','gpu'}
  live={};peak=cpuPeak=0
  for ev in trace['events']:
   token=(ev['allocationId'],ev['generation'])
   if ev['released']:
    prev=live.pop(token);assert prev['backingBytes']==ev['backingBytes'] and prev['owner']==ev['owner']
   else:
    if token in live:assert ev['backingBytes']==live[token]['backingBytes']
    live[token]=ev
   peak=max(peak,sum(e['backingBytes'] for e in live.values()))
   cpuPeak=max(cpuPeak,sum(e['backingBytes'] for e in live.values() if e['stage']=='decodedCPU'))
  assert cpuPeak<=32*1024**2 and peak==trace['peak']
  detail.update(decodedPeak=cpuPeak)
 return detail

def compare(root,other,out):
 cmd=[sys.executable,str(here.parent/'comparator/compare.py'),str(root)]
 if other:cmd.append(str(other))
 result=subprocess.run(cmd+['--out',str(out)],capture_output=True,text=True)
 (out/'stdout.log').write_text(result.stdout+result.stderr,encoding='utf8')
 info=load(out/'diff.json')
 assert info['exitCode']==result.returncode
 return {k:info[k] for k in ('counts','exitCode','reasons')}

def qualify(anchor,folder,dest,phase,jobs,common,extensions):
 dest.mkdir(exist_ok=False,parents=True)
 caseDirs={scope:dest/scope for scope in ['pair','candidate','extensions']}
 for path in caseDirs.values():
  path.mkdir()
  for f in ['equivalenceMap.json','rules.json','probe.js','host.mjs','clock-protocol.json','driver.mjs','candidate-config.json']:
   shutil.copyfile(anchor/f,path/f)
 site,artifact=directory_hash(V/'build/site')
 save(dest/'site.json',site)
 audit(anchor,dest/'anchor-check')
 result={'method':'synthetic','frameSource':'callbackProxy','hardware':'WAIVED_BY_USER / NOT_TESTED',
  'fixtures':fixture_check(),'artifactSha256':artifact,'rows':[],'issues':[],'missing':[],'shards':[],'checks':{}}
 errors=result['issues'];missing=result['missing']
 release=load(V/'atlas-release.json')
 app=dict(version=release['version'],commit=subprocess.check_output(['git','rev-parse','HEAD'],text=True,cwd=V).strip(),artifactSha256=artifact,
  instrumentation='probe',probeSha256=hashes()['probe.js'])
 result['provenance']='Commit is the most recent local checkpoint. Artifact hash identifies the pre-commit build.'
 for channel in channels:
  for job in jobs:
   f=folder/(channel+'-'+str(job)+'.time.json')
   if not f.exists():missing.append(f.name);continue
   j=load(f)
   result['shards'].append(j)
   if j['code'] or not 0<j['elapsed']<600:errors.append(f.name+' '+str(j))
  for key in common+extensions:
   name=channel+'-'+key
   try:
    f=folder/(name+'.json')
    data=load(f);raw=data['raw']
    play=schedule(key,data)
    scope='candidate' if key in common else 'extensions'
    out=caseDirs[scope]
    row=envelope(out,channel,key,app,folder,load(anchor/'candidate-config.json'),phase)
    if key in common:
     for suffix in ['.raw.json','.run.json']:
      file='C1-'+name+suffix
      shutil.copyfile(anchor/file,caseDirs['pair']/file)
     ref=load(anchor/('C1-'+name+'.run.json'))
     row['baselineWorst']=ref['metrics']['frameMs']['max']
     row['ratioWorst']=row['baselineWorst']/row['frameMs']['max']
    result['rows'].append(row)
    row['schedule']=play
    row['inspection']=check_view(channel,key,folder,raw,load(fixtures/(key+'.json')))
    if phase!='M2':
     detail=load(folder/(name+'.view.json'))
     extra=detail['extra'];wal=extra['wal']
     assert extra['saved'] and len(wal)==raw['commits']+(20 if key=='T1-main' else 0)
     assert [event['rev'] for event in wal]==list(range(1,len(wal)+1))
     assert all(e['ack']>=e['dispatch'] for e in wal) and len({e['id'] for e in wal})==len(wal)
     if key=='T3-main':
      assert extra['turns']==210 and extra['finalPage']==320 and extra['shown']>=201
      assert extra['evictions']>0 and extra['tilePeak']<=128*1024**2 and row['peakHeapMiB']<=512
     if key=='T4-main':
      assert 0<extra['peakDOM']<=64 and extra['restores']==6 and extra['peakDepth']==2 and extra['route']['id']=='board'
     if key=='T5-main':
      p=extra['persistence'];flushes=p['flushes']
      assert p['journalMaxWaitMs']==1000 and 0<len(flushes)<=len(wal)
      assert p['dispatchToAckMs']==[e['ack']-e['dispatch'] for e in wal]
      assert p['consecutiveDispatchGapMs']==[b['dispatch']-a['dispatch'] for a,b in zip(wal,wal[1:])]
      at=0
      for b in flushes:
       assert b['count']>0 and b['firstOp']==wal[at]['id']
       assert b['firstDirty']<=b['issued']<=b['dispatch']==wal[at]['dispatch']
       assert b['dirtyToDispatchMs']==b['dispatch']-b['firstDirty']
       at+=b['count']
      assert at==len(wal)
      assert extra['checks']==300 and extra['posters']>=600 and extra['revision']==300
     extra['maxAckMs']=max(e['ack']-e['dispatch'] for e in wal)
     row['observations']={k:v for k,v in extra.items() if k!='wal'}
     if key=='T5-main':
      worst=max(b['dirtyToDispatchMs'] for b in flushes)
      if worst>p['journalMaxWaitMs']:errors.append(f'{name} firstDirty to first dispatch {worst} ms exceeds {p["journalMaxWaitMs"]} ms')
   except FileNotFoundError as e:missing.append(str(e))
   except Exception as e:errors.append(name+' '+traceback.format_exc()[-680:])
 minutes=sum(j['elapsed'] for j in result['shards'])/60
 result['runnerMinutes']=minutes
 result['near600']=[j for j in result['shards'] if j['elapsed']>=540]
 if minutes>65:errors.append('65 runner-minute cap')
 for scope,ref in [('candidate','pair'),('extensions',None)]:
  if scope=='extensions' and not extensions:continue
  check=compare(caseDirs[ref or scope],caseDirs[scope] if ref else None,dest/(scope+'-comparison'))
  result['checks'][scope]=check
  if check['exitCode']:errors.append(scope+' '+str(check))
  expected=len(channels)*len(common if ref else extensions)
  if check['counts'].get('baseline')!=expected:missing.append(scope+' expected '+str(expected))
  if ref and check['counts'].get('candidate')!=expected:missing.append('candidate coverage')
 save(dest/'results.json',result)
 return result
if __name__=='__main__':
 import argparse
 parser=argparse.ArgumentParser()
 for k in ('anchor','raw','output'):parser.add_argument(k,type=Path)
 parser.add_argument('phase')
 a=parser.parse_args()
 m2=a.phase=='M2'
 result=qualify(a.anchor,a.raw,a.output,a.phase,['0','M2','ink','variants'] if m2 else ['0','1','2'],
  keys[:4] if m2 else keys,['T0-ink-gate','T2-1','T2-2','T2-3'] if m2 else [])
 print(len(result['rows']),result['checks'],result['missing'][:2],result['issues'][:3])
 sys.exit(2 if result['missing'] else int(bool(result['issues'])))
