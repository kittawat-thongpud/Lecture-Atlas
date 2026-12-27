"""Seal measured legacy data. The probe host clock is never a display measurement."""
from gate import *
sys.path.insert(0,str(V/'harness/comparator'))
from emit import attached,emit,explain,load,save,digest,enc,math
from compare import diff
I=R/'isolated'; D=R/'retry-shards'; C=R/'capture'; B=R/'baseline'; A=V/'harness/adapters/legacy-v049'
def samples():
    out={}
    for p in (R/'archives').glob('*.atlas'):
        magic,n,h,d=p.read_bytes().split(b'\n',3)
        assert magic==b'LECTURE-ATLAS/1' and digest(d[:int(n)])==h.decode()
        m=json.loads(d[:int(n)]);d=d[int(n):]
        for b in m['binaries']:
            assert digest(d[:b['size']])==b['hash'];d=d[b['size']:]
        assert not d
        key=p.stem;local=dict(m['local']);g=m['tables']['lecture-library-groups']
        if key=='empty':assert not local and not m['binaries']
        if key=='folders':assert len(g['groups'])==2 and len(g['assignments'])==1
        if key=='trash':assert len(g['trash'])==1
        if key=='board':assert json.loads(local['lecture-mind-map-v1/board'])['links']
        if key=='multi-page':assert json.loads(local['lecture-board-library-v1'])['notebooks'][0]['details']['1']['extraPages']
        if key=='media':assert 'data:image/' in str(local)
        if key=='thai-cjk':assert 'สวัสดี' in str(m) and '中文' in str(m)
        out[key]=dict(file=p.name,sha256=sha(p),size=p.stat().st_size,metadataSha256=h.decode())
    assert set(out)==set('empty folders trash board multi-page media thai-cjk'.split())
    return out
def web():
    return {p.relative_to(OLD).as_posix():sha(p) for p in (OLD/'web').rglob('*') if p.is_file()}
def integrity():
    for name,s in load(C/'freeze.json').items():
        assert sha(B/name if (B/name).exists() else A/name)==s,name
    assert sha(B/'probe.js')==sha(A/'probe.js')
def package(channel,key,artifact):
    run=channel+'-'+key;source=I if (I/(run+'.json')).exists() else D if (D/(run+'.json')).is_file() else C;cap=load(source/(run+'.json'));raw=cap['raw']
    meta=load(Path(read(R/'G1.json')['fixtures'])/(key+'.json'))
    t=raw['calibration'];period=raw['period']
    observed=1000*sum(max(1,math.floor((b-a)/period+.5)) for a,b in zip(t,t[1:]))/(t[-1]-t[0])
    assert cap['key']==key and raw['elapsedUs']>=meta['activeUs']
    assert raw['dispatched']==raw['planCount'] and not raw['errors'] and not raw['issues'], (run,raw['dispatched'],raw['planCount'],raw['errors'][:3],raw['issues'][:3])
    state=cap['state'];kind=meta['id']
    assert raw['commits']==meta['commits'],(run,raw['commits'],meta['commits'])
    if kind in ('T1','T5'):assert state['canvasRecords']==10000
    if kind=='T1':assert raw['undo']==10
    if kind=='T2':assert state['canvasRecords']==10090 and state['media']==10
    if kind=='T3':assert state['pdfAnnotations']==20480 and raw['pageSteps']==210
    if kind=='T4':assert state['cards']==161 and state['links']==320
    if kind=='T5':assert raw['peers']==300 and raw['duplicates']==30
    dev=dict(alias=channel,model='local headless callback clock',platform='windows',os=cap['os'],webview=channel+' '+cap['browser'],gpuDriver=None,pen='synthetic',firmware=None,resolutionPx=cap['observed']['screen'],viewportCssPx=[1280,720],dpr=cap['observed']['devicePixelRatio'],requestedHz=raw['hz'],observedHz=observed,powerMode=None)
    if source==I:assert raw['crossOriginIsolated'] and 0<raw['resolution']<.1
    probe=B/('probe-isolated.js' if source==I else 'probe-drain.js' if source==D else 'probe.js')
    app=dict(version='0.4.49',commit=PIN,artifactSha256=artifact,instrumentation='probe',probeSha256=sha(probe))
    r=emit(B,meta,raw,dev,app,sha(source/'freeze.json'),load(B/'configuration.json'),run,cap['utc'])
    r['evidence']['trace']=[attached(B,probe,'probe',raw['elapsedUs'])]
    r['evidence']['samples'][0]['endUs']=raw['elapsedUs']
    r['comparison']['reasons']=['baseline only. Calibrated headless callback class, no physical refresh, submit or present evidence.']
    r['case'].update(performancePreset='legacy-stock',adaptivePreset='unsupported')
    save(B/(run+'.run.json'),r)
    m=r['metrics']
    return dict(id=run,proxyHz=raw['hz'],sampleHz=meta['sampleHz'],dispatched=raw['dispatched'],commits=raw['commits'],seeded=cap['state'],elapsedUs=raw['elapsedUs'],
        **{k:m[k] for k in ('frameMs','interFrameJitterMs','peakHeapMiB','droppedPct','legacySpreadMs')})
def files():
    return {str(p.relative_to(R)):sha(p) for d in [B,C,D,I,R/'archives'] for p in d.iterdir() if p.is_file()}
def check(g):
    g['evidence_paths']+=['capture/timings.json','archives','baseline','baseline-validation/diff.json','synthetic-summary.json']
    integrity()
    f=load(D/'freeze.json')
    assert sha(A/'drain.py')==f['driver'] and sha(D/'probe-drain.js')==f['probe'] and sha(C/'freeze.json')==f['original']
    (B/'probe-drain.js').write_bytes((D/'probe-drain.js').read_bytes())
    for p in D.glob('*-T[0-6]-*.json'):
        raw=load(p)['raw']
        if raw['dispatched']!=raw['planCount'] or raw['errors'] or raw['issues']:
            g['evidence_paths'].append(str(p))
            raise ValueError((p.name,raw['dispatched'],raw['planCount'],raw['errors'][:3],raw['issues'][:3],raw['elapsedUs']))
    isolation=load(I/'freeze.json')
    assert isolation['driver']==sha(A/'isolated.py') and isolation['host']==sha(A/'isolated-host.mjs')
    assert isolation['probe']==sha(I/'probe-isolated.js') and isolation['previous']==sha(D/'freeze.json')
    (B/'probe-isolated.js').write_bytes((I/'probe-isolated.js').read_bytes())
    timings=load(C/'timings.json')
    assert len(timings['jobs'])==8 and all(j['exitCode']==0 for j in timings['jobs']),timings
    jobs=timings['jobs']
    # Record why a frozen shard was replaced before inspecting its replacement metrics.
    defects=[]
    for original in C.glob('*-T[0-6]-*.json'):
        raw=load(original)['raw'];frames=raw['frames']
        nonIncreasing=[i for i,(u,v) in enumerate(zip(frames,frames[1:])) if u[0]>=v[0]]
        if nonIncreasing or raw['dispatched']!=raw['planCount']:
            assert (D/original.name).is_file()
            defects.append(dict(file=original.name,delivered=raw['dispatched'],planned=raw['planCount'],nonIncreasingCallbackIndices=nonIncreasing))
    timings['invalidInitialCaptures']=defects
    timings['initialRunnerMinutes']=timings['runnerMinutes']
    timings['initialJobs']=jobs
    timings['jobs']=[]
    retry=[]
    for j in jobs:
        p=D/(j['channel']+'-'+j['job']+'.json')
        if p.is_file():
            j=load(p);retry.append(j)
            assert j['exitCode']==0
            for k in [['T0-120','T0-240','T1-main'],['T2-0','T3-main'],['T4-main','T5-main']][int(j['job'])]:
                assert (D/(j['channel']+'-'+k+'.json')).exists()
        if (I/p.name).exists():
            j=load(I/p.name);retry.append(j)
            assert j['exitCode']==0 and j['job']=='2' and j['channel']=='msedge'
            for case in ['msedge-T4-main','msedge-T5-main']:
                assert (I/(case+'.json')).is_file()
        timings['jobs'].append(j)
    timings['retryJobs']=retry
    assert {j['channel'] for j in retry if j['job']=='0'}=={'chrome','msedge'}
    timings['runnerMinutes']=sum(j['wallSeconds'] for j in timings['jobs'])/60
    timings['allAttemptsMinutes']=timings['initialRunnerMinutes']+sum(j['wallSeconds'] for j in retry)/60
    timings['initialWallSeconds']=timings.pop('wallSeconds')
    artifact=save(B/'web-map.json',web());save(B/'sample-index.json',samples())
    variants=[]
    root=Path(read(R/'G1.json')['fixtures'])
    for i,pos in enumerate((0,31,32,5000)):
        m=load(root/f'T2-{i}.json');data=load(root/m['content'])
        assert data['gifAfter']==[pos+800*j for j in range(6)]
        seq=[-1]*10000
        for j in reversed(range(6)):seq.insert(data['gifAfter'][j],j)
        assert [seq.index(j)-j for j in range(6)]==data['gifAfter']
        timeline=[(tick//40000)%60 for tick in range(0,m['activeUs'],40000)]
        assert timeline.count(0)==25 and timeline[-1]==59
        variants.append(dict(index=i,order=data['gifAfter'],fakeClockDigest=digest(enc(timeline))))
    save(B/'placement-tests.json',variants)
    rows=[];leaks={}
    for channel in ('chrome','msedge'):
        counts=load(C/(channel+'-leaks.json'))['counts']
        assert [c['cycle'] for c in counts]==[0,10,20,30]
        leaks[channel]={k:v-counts[0][k] for k,v in counts[-1].items() if k!='cycle'}
        for key in load(B/'equivalenceMap.json')['cases']:rows.append(package(channel,key,artifact))
    assert len(rows)==14
    result=diff(B,None,R/'baseline-validation')
    assert result==0,read(R/'baseline-validation/diff.json')
    summary=dict(measurement='synthetic / callbackProxy / probe. Local concurrent channels, serial jobs per channel. Counts are callback estimates only.',rows=rows,leakDeltas=leaks,timing=timings,under65=timings['runnerMinutes']<=65,under10Each=all(j['wallSeconds']<=600 for j in timings['jobs']))
    byName={row['id']:row for row in rows}
    for name,row in byName.items():
        record=load(B/(name+'.run.json'))
        source=I if (I/(name+'.json')).exists() else D if (D/(name+'.json')).is_file() else C
        assert record['harnessCommit']==sha(source/'freeze.json')
        raw=load(source/(name+'.json'))['raw']
        assert load(B/(name+'.raw.json'))==raw
        row['source']=source.name
        row['drainMs']=raw.get('drainUs',0)/1000 if 'drainUs' in raw else None
        row['maxDeliveryLateMs']=max(((p[1]-p[0])/1000 for p in raw['arrivals']),default=None)
    write(R/'synthetic-summary.json',summary)
    assert summary['under65'] and summary['under10Each']
    g['proof']=dict(envelopes=len(rows),samples=7,minutes=timings['runnerMinutes'],under65=summary['under65'],leakDeltas=leaks,freeze=save(R/'synthetic-files.json',files()))
if __name__=='__main__':run(3,check)
