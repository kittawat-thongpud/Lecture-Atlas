from compare import *
from emit import emit,explain,attached
import subprocess
def suite(folder):
    folder.mkdir(parents=True)
    tests=[]
    def check(name,actual,expected):
        if actual!=expected:raise AssertionError((name,actual,expected))
        tests.append(dict(name=name,expected=expected,actual=actual))
    base=folder/'left';trial=folder/'right';zero='0'*64
    def record(root,label,times,version='0.4.49'):
        root.mkdir(exist_ok=True)
        cfg={'maxConcurrentAnimatedGifsInViewport':4,'schema':int(version!='0.4.49')}
        eq=dict(protocolVersion=1,cases={'T2-0':dict(assetSha256=zero,eventsSha256=zero,seed=44903,workloadClass='common',
           configs={v:digest(enc(cfg|dict(schema=i))) for i,v in enumerate(['0.4.49','1.0.0-dev.1'])})})
        save(root/'equivalenceMap.json',eq);save(root/'rules.json',dict(required={'synthetic':['frameMs','interFrameJitterMs']}))
        device=dict(alias='test',model='synthetic',platform='web',os='test',webview='test',gpuDriver=None,pen=None,firmware=None,
            resolutionPx=[1920,1080],viewportCssPx=[1920,1080],dpr=1,requestedHz=120,observedHz=120,powerMode=None)
        meta=dict(id='T2',variant='0',seed=44903,sampleHz=240,assetSha256=zero,eventsSha256=zero,activeUs=60000)
        app=dict(version=version,commit='e'*40,artifactSha256=zero,instrumentation='stock',probeSha256=None)
        raw=dict(frames=[[t,120,1,True] for t in times],distributions={})
        return emit(root,meta,raw,device,app,zero,cfg,label,'2001-01-01T00:00:00Z')
    def write_case(root,x):save(root/'test.run.json',x)
    steady=[0,8000,16000,24000];slow=[0,8000,24000,32000]
    x=record(base,'unit-a',steady);write_case(base,x)
    def cli(code,y):
        y['baselineId']=x['runId'];explain(y);write_case(trial,y)
        result=folder/str(code)
        rc=subprocess.run([sys.executable,str(Path(__file__).with_name('compare.py')),str(base),str(trial),'--out',str(result)]).returncode
        check('CLI '+str(code),rc,code)
        check('structured outcome '+str(code),load(result/'diff.json')['exitCode'],code)
        assert (result/'diff.md').is_file()
    cli(0,record(trial,'unit-b',steady))
    cli(1,record(trial,'unit-b',slow))
    a=next(v for v in load(folder/'1/diff.json')['deltas'] if v['metric']=='interFrameJitterMs.p95')
    check('zero base',[a['relativePct'],a['delta']],[None,8])
    y=record(trial,'unit-b',slow)
    y['device'].update(requestedHz=60,observedHz=60);cli(2,y)
    def challenge(label,edit,want=2,src=x,root=base):
        z=deepcopy(src);edit(z)
        try:code=int(bool(validate(root,z)))
        except (ValueError,KeyError,TypeError,IndexError,FileNotFoundError):code=2
        check(label,code,want)
    duplicate=deepcopy(x)
    badraw=load(base/'unit-a.raw.json')
    badraw['distributions']['frameMs']=[9,9,9]
    badfile=base/'duplicate.json';save(badfile,badraw)
    duplicate['evidence']['samples']=[attached(base,badfile,'raw',60000)]
    challenge('duplicate frame data conflicts',lambda z:None,2,duplicate,base)
    for key in x:challenge('missing '+key,lambda z:z.pop(key))
    for k in x['case']:challenge('case '+k,lambda z:z['case'].pop(k))
    for k in x['metrics']:challenge('metric '+k,lambda z:z['metrics'].pop(k))
    for k in ['assetSha256','eventsSha256','equivalenceMapSha256','rulesetSha256','configSha256']:
        challenge('drift '+k,lambda z:z['case'].update({k:'c'*64}))
    challenge('required null reason',lambda z:(z['metrics'].update(frameMs=None),explain(z)))
    challenge('zero unauthorized',lambda z:z['metrics'].update(hotCpuMs=0))
    challenge('raw hash',lambda z:z['evidence']['samples'][0].update(sha256=zero))
    challenge('outside path',lambda z:z['evidence']['samples'][0].update(path='../left/test.run.json'))
    challenge('unsupported hidden omission',lambda z:z['missingReasons'].clear())
    challenge('proxy present count',lambda z:z['metrics'].update(presentCount=4))
    challenge('counterfeit Hz',lambda z:z['device'].update(observedHz=60))
    challenge('hot summary without attribution',lambda z:(z['metrics'].update(hot4msBreaches=0),explain(z)))
    challenge('phase jitter',lambda z:z['metrics']['interFrameJitterMs'].update(n=4))
    for k in ['method','frameSource','performancePreset','sampleHz','cache','eventsSha256']:
        check('join '+k,identity(x)==identity(x|dict(case=x['case']|{k:'different'})),False)
    for edit in [dict(instrumentation='probe'),dict(probeSha256='9'*64)]:
        check('different probe',identity(x)==identity(x|dict(app=x['app']|edit)),False)
    for y0 in [[0,8,24,32,48],[0,8,16,32,48]]:
        out,_=stats([[v*1000,120,1,True] for v in y0])
        check('spread',out['legacySpreadMs'],8)
        check('jitter median',out['interFrameJitterMs']['p50'],8 if y0[2]==24 else 0)
    for boundary in ['hidden','mode','epoch']:
        raw=[[v*1000,120,1,True] for v in [0,8,16]]
        if boundary=='hidden':raw.append([20000,120,1,False])
        raw.extend([[v*1000,60 if boundary=='mode' else 120,2 if boundary=='epoch' else 1,True] for v in [500,508,516]])
        summary,cuts=stats(raw)
        check(boundary,[cuts,summary['interFrameJitterMs']['n'],summary['interFrameJitterMs']['max']],[[3],2,0])
    check('outlier retained',stats([[v*1000,120,1,True] for v in [0,8,108,116]])[0]['interFrameJitterMs']['max'],92)
    v=record(trial,'unit-b',steady,'1.0.0-dev.1')
    v['baselineId']=x['runId']
    v['policySamples']=[EXAMPLE|dict(frameSource='callbackProxy',frameId=i,presentIntervalMs=None) for i in range(4)]
    v['metrics'].update(throttleMs=0,pauseMs=0,peakSceneBytes=24)
    alloc=trial/'allocation.json'
    v['allocationTraceSha256']=save(alloc,[dict(allocationId=i,stage='gpu',owner='renderer',backingBytes=12,timestamp=i,assetId='asset',generation=i,fence='held') for i in [1,2]])
    v['evidence']['trace']=[attached(trial,alloc,'allocation',60000)]
    explain(v)
    check('V1 allocation and policy',validate(trial,v),[])
    check('explicit cross-version equivalence',identity(x)==identity(v),True)
    for k in EXAMPLE:challenge('policy missing '+k,lambda z:z['policySamples'][0].pop(k),2,v,trial)
    challenge('swap peak mismatch',lambda z:z['metrics'].update(peakSceneBytes=12),2,v,trial)
    challenge('allocation digest',lambda z:z.update(allocationTraceSha256=zero),2,v,trial)
    challenge('incomplete over regression',lambda z:(z['policySamples'][0].update(activeLeaseCount=5),z.update(allocationTraceSha256=zero)),2,v,trial)
    challenge('lease cap',lambda z:z['policySamples'][0].update(activeLeaseCount=5),1,v,trial)
    challenge('callback late false hard',lambda z:z['policySamples'][0].update(overrunReason='missed-present'),1,v,trial)
    challenge('throttle overlap',lambda z:z['policySamples'][0].update(pauseMs=1,throttleMs=1),2,v,trial)
    e=trial/'policy.json';save(e,v['policySamples'])
    external=deepcopy(v);external['policySamples']=[];external['evidence']['samples'].append(attached(trial,e,'policy',60000))
    check('external policy',validate(trial,explain(external)),[])
    challenge('disallow two sources',lambda z:z.update(policySamples=v['policySamples']),2,external,trial)
    pr=deepcopy(v);pr['case'].update(frameSource='present',method='host-trace')
    pr['policySamples']=[EXAMPLE|dict(frameId=i) for i in range(4)]
    check('8.7 late',policy(pr,{'allocation':(alloc,v['allocationTraceSha256'])}),[])
    pr['policySamples'][2].update(presentIntervalMs=16.667,overrunReason='missed-present',policyState='hard',pauseMs=8)
    pr['metrics']['pauseMs']=8
    check('16.667 missed',policy(pr,{'allocation':(alloc,v['allocationTraceSha256'])}),[])
    for stage in ['PR','M0','M1','M2','M3','RC']:
        for case in ['ink-gate','dot']:
            pr.update(milestone=stage);pr['case'].update(id='T0',variant=case)
            check('blocking '+stage+case,standard(pr),stage in ('M2','M3','RC') and case=='ink-gate')
    for mode in ('relative','unsupported','round'):
        y=record(trial,'unit-b',steady);y.update(baselineId=x['runId'])
        if mode=='relative':y['case']['performancePreset']='alternate'
        if mode=='unsupported':y['case']['workloadClass']='extension'
        if mode=='round':y['case']['roundCount']=2
        write_case(trial,explain(y))
        check(mode,diff(base,trial,folder/mode),2)
    save(folder/'tests.json',tests)
    return len(tests)

