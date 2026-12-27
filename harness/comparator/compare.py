"""Run: python compare.py BASE [CANDIDATE] --out <diff-directory>."""
from contract import *
import argparse,sys
from statistics import median

def identity(r):
    d=r['device']; c=r['case']; a=r['app']
    return enc([r['harnessCommit'],r['protocolVersion'],a['instrumentation'],a['probeSha256'],
        {k:v for k,v in d.items() if k!='observedHz'},
        {k:v for k,v in c.items() if k not in ('round','effectiveConfig','configSha256','excluded')}])
def group(root):
    entries={};ids=set();errors=[]
    for p in sorted(root.glob('*.run.json')):
        r=load(p);errors.extend(validate(root,r))
        need(r['runId'] not in ids,'duplicate run ID');ids.add(r['runId'])
        c=r['case'];key=identity(r)
        batches=entries.setdefault(key,{})
        need(c['round'] not in batches,'duplicate round')
        batches[c['round']]=r
    need(entries,'no runs')
    for runs in entries.values():
        need(1 in runs and len(runs)==runs[1]['case']['roundCount'],'missing round')
    return entries,errors,ids
def threshold(path,base,r):
    synth=r['case']['method']=='synthetic'
    if path.startswith(('submitMs.p9','interFrameJitterMs.p9')):
        return base+max(1,base*.10) if synth else base+max(.25,base*.05)
    if path=='droppedPct' and synth:return base+.5
    if path=='peakHeapMiB' and synth:return base+max(5,base*.05)
    if path in ('ackedOpsLost','duplicatedOps','stalePublishes','retainedWorkers','retainedListeners'):return 0
    return None
def scalars(m):
    for k,v in m.items():
        if isinstance(v,dict):
            for a,n in v.items():
                if NUM(n):yield k+'.'+a,n
        elif NUM(v):yield k,v
def units(k):
    k=k.split('.')[0] if not k.endswith('.n') else 'n'
    return next((s for s in ['MiBMin','PctPerHour','MiB','Pct','Ms','Bytes','Fps'] if k.endswith(s)),'count')
def extension_coverage(x,y,root):
    """Only the exact C1 capability map permits these additional v1 counters."""
    frozen='499e394eeb165d7f88fdbf9ce219ec58259d40af3f0887f1c331b9e67f569599'
    fixed='9ec94c08832a6b916bc0aa0ce604ed05e88d5bb1b2bd281943d1089497e27185'
    seal=x['case']['equivalenceMapSha256']
    if seal not in (frozen,fixed) or x['app']['version']!='0.4.49':return set()
    if not y['app']['version'].startswith('1.'):return set()
    eq=load(root/'equivalenceMap.json')
    need(digest((root/'equivalenceMap.json').read_bytes())==seal,'unsealed capabilities')
    expected={'policy':['throttleMs','pauseMs'],'allocation':['peakSceneBytes']}
    if seal==fixed:
        need(eq['protocolId']=='lecture-atlas/callbackProxy/fixed-240/v2','wrong protocol')
        need(y['case']['equivalenceMapSha256']==fixed,'different v2 identity')
        for run in [x,y]:
            need(run['device']['requestedHz']==240 and abs(run['device']['observedHz']-240)<=1,'fixed 240 Hz class')
        expected['T5']={'consecutiveDispatchGapMs': 'per adjacent pair of operation dispatch times', 'dirtyToDispatchMs': 'per flush, journal firstDirty to first writer dispatch', 'dispatchToAckMs': 'per operation, writer dispatch to transaction receipt', 'names': ['dirtyToDispatchMs', 'dispatchToAckMs', 'consecutiveDispatchGapMs'], 'scope': 'Prometheus only'}
    need(eq['extensionMetrics']==expected,'bad capabilities')
    ext=set(eq['extensionMetrics']['policy'])
    if x['case']['id']=='T2':ext.update(eq['extensionMetrics']['allocation'])
    for k in ext:
        need(x['metrics'][k] is None and NUM(y['metrics'][k]) and y['metrics'][k]>=0,'missing extension '+k)
    return ext

def diff(left,right,root):
    root.mkdir(parents=True,exist_ok=True)
    rows=[];why=[];counts={};aggregates=[]
    code=2
    try:
        a,problems,ids=group(left);why+=problems
        counts['baseline']=len(ids)
        if right is not None:
            b,problems,ids2=group(right)
            why+=problems;counts['candidate']=len(ids2)
            need(not ids&ids2 and a.keys()==b.keys(),'incomparable identity, workload, device, or probe')
            for key in a:
                grouped={}
                for i,x in a[key].items():
                    y=b[key][i]
                    need(y['baselineId'] in (x['runId'],x['groupId']),'wrong baseline anchor')
                    before,after=map(lambda r:dict(scalars(r['metrics'])),[x,y])
                    extra=extension_coverage(x,y,right)
                    need(before.keys()==after.keys()-extra and not before.keys()&extra,'metric coverage differs')
                    for k in sorted(extra):
                        rows.append(dict(run=y['runId'],metric=k,unit=units(k),platform=y['device']['platform'],
                          baseline=None,candidate=after[k],delta=None,relativePct=None,threshold=None,verdict='extension',
                          reason='C1 does not expose this metric. Absolute v1 policy and allocation checks apply.'))
                    for k,base in before.items():
                        cand=after[k];change=cand-base;limit=threshold(k,base,y)
                        fail=limit is not None and cand>limit
                        if fail:why.append(y['runId']+' '+k)
                        rows.append(dict(run=y['runId'],metric=k,unit=units(k),platform=y['device']['platform'],baseline=base,candidate=cand,delta=change,
                          relativePct=None if base==0 else 100*change/base,threshold=limit,verdict='fail' if fail else 'pass' if limit is not None else 'diagnostic',
                          reason='absolute delta only' if not base else 'matched rounds'))
                        grouped.setdefault(k,[]).append(cand)
                aggregates.append(dict(anchor=a[key][1]['groupId'],candidate={k:dict(median=median(v),worst=max(v)) for k,v in grouped.items()}))
        code=int(bool(why))
    except (ValueError,KeyError,IndexError,TypeError,OSError,AttributeError,OverflowError,RecursionError) as e:
        why.append(type(e).__name__+' '+str(e))
    result=dict(exitCode=code,outcome=['pass','fail','incomplete'][code],reasons=why,counts=counts,deltas=rows,rounds=aggregates,scope='contract and paired regression only')
    save(root/'diff.json',result)
    lines=['# Telemetry '+result['outcome'],'',*why,'',str(counts),'','|Run|Metric|Base|Trial|Change|%|Result|','|---|---|---:|---:|---:|---:|---|']
    for t in rows:lines.append('|'+('|'.join(str(t[k]) if t[k]!=None else '—' for k in ('run','metric','baseline','candidate','delta','relativePct','verdict')))+'|')
    (root/'diff.md').write_text('\n'.join(lines)+'\n','utf8')
    return code
if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('base',type=Path);cli.add_argument('candidate',nargs='?',type=Path)
    cli.add_argument('--out',type=Path,required=True)
    args=cli.parse_args();sys.exit(diff(args.base,args.candidate,args.out))
