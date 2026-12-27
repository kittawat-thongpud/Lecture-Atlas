"""05 §4. A null needs an explanation and can never satisfy a required metric."""
import hashlib,json,math,re,datetime,unicodedata
from pathlib import Path
from copy import deepcopy
from collections import Counter

DOC=next((Path(__file__).resolve().parents[2]/'docs/vnext-architecture').glob('05-*.md'))
TEMPLATE,EXAMPLE=[json.loads(x) for x in re.findall(r'```json\n(.*?)\n```',DOC.read_text('utf8'),re.S)]
DIST=set('hotCpuMs mainCpuMs hotElapsedMs submitMs inputToDisplayMs frameMs interFrameJitterMs gcPauseMs walDispatchMs walAckMs'.split())
NUM=lambda x:type(x) in (int,float) and math.isfinite(x)
COUNT=lambda x:type(x)==int and x>=0
HEX=lambda x:isinstance(x,str) and re.fullmatch('[a-f0-9]{64}',x)
def need(condition,why):
    if not condition:raise ValueError(why)
def enc(obj):return unicodedata.normalize('NFC',json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)).encode()
def digest(b):return hashlib.sha256(b).hexdigest()
def save(path,o):path.write_bytes(enc(o));return digest(path.read_bytes())
def load(p):
    def unique(items):
        d=dict(items);need(len(items)==len(d),'duplicate JSON key');return d
    need(p.stat().st_size<=256*1024**2,'telemetry exceeds read limit')
    v=json.loads(p.read_text('utf8'),object_pairs_hook=unique);enc(v);return v
def shape(t,x,where=''):
    if isinstance(t,dict):
        need(isinstance(x,dict) and set(t)==set(x),'keys '+where)
        for k,v in t.items():
            if k!='missingReasons':shape(v,x[k],where+'.'+k)
    elif isinstance(t,list):need(isinstance(x,list),'array '+where)
def zeros(r):
    for k in r['metrics']:
        if k=='taskCounts':continue
        r['metrics'][k]=None
def nulls(x,path=''):
    if x is None:yield path
    elif isinstance(x,dict):
        for k,v in x.items():
            if k!='missingReasons':yield from nulls(v,(path+'.'+k).strip('.'))
    elif isinstance(x,list):
        for i,v in enumerate(x):yield from nulls(v,f'{path}.{i}')
def summarize(vals):
    a=sorted(vals);n=len(a)
    need(n and all(NUM(v) and v>=0 for v in a),'bad distribution')
    return {'n':n,'max':a[-1],**{'p'+str(p):a[math.ceil(p*n/100)-1] for p in (50,95,99)}}
def stats(frames):
    dt=[];j=[];cuts=[];prev=None;d=None;miss=0;active=0
    for i,f in enumerate(frames):
        t,hz,segment,visible=f[:4]
        need(COUNT(t) and NUM(hz) and hz>0 and COUNT(segment) and type(visible)==bool,'frame')
        if not visible:
            if prev:cuts.append(i)
            prev=None;d=None;continue
        active+=1
        if prev and prev[1:]==(hz,segment):
            x=(t-prev[0])/1000
            need(x>0,'out-of-order clock')
            dt.append(x);miss+=max(0,math.floor(x*hz/1000+.5)-1)
            if d is not None:j.append(abs(x-d))
            d=x
        else:
            if prev:cuts.append(i)
            d=None
        prev=(t,hz,segment)
    a=summarize(dt)
    return dict(frameMs=a,interFrameJitterMs=summarize(j),legacySpreadMs=a['p95']-a['p50'],
        activeFrameCount=active,droppedCount=miss,droppedPct=100*miss/(len(dt)+miss)),cuts
def evidence(root,r):
    found={};seen=set()
    for group,items in r['evidence'].items():
        for rec in items:
            path=Path(rec['path']);p=(root/path).resolve()
            need(not path.is_absolute() and p.is_relative_to(root.resolve()) and p.is_file() and p not in seen,'evidence path')
            seen.add(p)
            need(HEX(rec['sha256']) and digest(p.read_bytes())==rec['sha256'],'evidence hash')
            need(rec['mediaType'] and rec['captureMethod'] and COUNT(rec['startUs']) and COUNT(rec['endUs']) and rec['endUs']>=rec['startUs'],'capture metadata')
            role=rec.get('role')
            if role in ('raw','allocation','policy','probe'):
                need(role not in found,'duplicate role')
                found[role]=(p,rec['sha256'])
    return found
def policy(r,files):
    m,c=r['metrics'],r['case'];a=r['policySamples'];legacy=r['app']['version']=='0.4.49'
    if 'policy' in files:
        need(not a,'ambiguous policy');a=load(files['policy'][0])
    failures=[]
    if not a:
        need(legacy and r['missingReasons'].get('policySamples')=='unsupported' and m['throttleMs'] is m['pauseMs'] is None,'policy missing')
    else:
        total=[0,0];seen=set();frames=set()
        for e in a:
            need(set(EXAMPLE)<=set(e),'partial policy')
            key=tuple(e[k] for k in ('epoch','frameId','segmentId'))
            need(all(map(COUNT,key)) and key not in seen,'duplicate policy')
            seen.add(key);frames.add(key[:2])
            need(e['frameSource']==c['frameSource'] and e['policyState'] in ('normal','soft','hard','recover')
                 and e['overrunReason'] in ('none','soft-cpu','soft-gpu','cpu-budget','frame-deadline','missed-present'),'state')
            need(COUNT(e['activeLeaseCount']) and type(e['callbackLate'])==bool,'leases')
            if e['activeLeaseCount']>c['effectiveConfig']['maxConcurrentAnimatedGifsInViewport']:failures.append('lease-cap')
            for field in ('hotCpuMs','mainCpuMs','hotElapsedMs','presentIntervalMs','callbackIntervalMs','refreshHz'):
                if e[field] is not None:need(NUM(e[field]) and e[field]>=0,field)
            need(e['refreshHz']==r['device']['requestedHz'],'policy Hz')
            t,p=e['throttleMs'],e['pauseMs']
            need(NUM(t) and NUM(p) and min(t,p)>=0 and not t*p,'overlap')
            total[0]+=t;total[1]+=p
            if c['frameSource']=='callbackProxy':
                need(e['presentIntervalMs'] is None,'proxy as present')
                if e['overrunReason']=='missed-present':failures.append('uncorroborated miss')
            elif c['frameSource']=='present':
                x=e['presentIntervalMs'];need(NUM(x) and x>0,'present missing')
                if e.get('eligibility')=='active':
                    missed=bool(e.get('skippedVsyncs',int(x*e['refreshHz']/1000+.5)>=2))
                    if missed!=(e['overrunReason']=='missed-present') or (missed and e['policyState']!='hard'):failures.append('present mismatch')
                    if not missed and e['overrunReason']=='none' and e['policyState']=='normal' and p:failures.append('budget pause in normal')
        need(len(frames)==m['activeFrameCount'] and sum(total)<=c['activeMs'] and all(NUM(m[k]) and math.isclose(m[k],n) for k,n in zip(['throttleMs','pauseMs'],total)),'policy totals')
    if c['id']=='T2' and not legacy or r['allocationTraceSha256'] is not None or 'allocation' in files:
        need('allocation' in files and HEX(r['allocationTraceSha256']) and files['allocation'][1]==r['allocationTraceSha256'],'allocation digest')
        trace=load(files['allocation'][0]);need(isinstance(trace,list) and trace,'empty allocation')
        ledger={};peak=0;last=-1
        for x in trace:
            need(set('allocationId stage owner backingBytes timestamp assetId generation fence'.split())<=set(x) and x['stage'] in ['source','decodedCPU','transfer','staging','gpu'] and COUNT(x['backingBytes']) and x['timestamp']>=last,'allocation')
            last=x['timestamp'];ident=(x['allocationId'],x['generation'])
            if x.get('released'):ledger.pop(ident)
            else:ledger[ident]=x['backingBytes']
            peak=max(peak,sum(ledger.values()))
        need(m['peakSceneBytes']==peak,'allocation peak')
    elif c['id']=='T2':need(r['missingReasons'].get('allocationTraceSha256')=='unsupported','Legacy allocation')
    return failures
def validate(root,r):
    enc(r);shape(TEMPLATE,r)
    c=r['case'];m=r['metrics'];dev=r['device'];app=r['app'];reasons=r['missingReasons']
    need(type(reasons)==dict and all(isinstance(v,str) and v.strip() for v in reasons.values()),'reasons')
    need(set(nulls(r))==set(reasons)-{'policySamples'},'missingReasons mismatch')
    for v in [r['groupId'],r['runId'],app['version'],dev['alias'],dev['model'],dev['os'],dev['platform'],dev['webview'],c['variant'],c['input'],c['performancePreset'],c['adaptivePreset'],r['gate']['ruleset']]:
        need(isinstance(v,str) and v.strip(),'identity')
    need(r['measuredAtUtc'].endswith('Z') and datetime.datetime.fromisoformat(r['measuredAtUtc']).utcoffset()==datetime.timedelta(0),'UTC')
    need(r['protocolVersion']==r['schemaVersion']==c['fixtureVersion']==1 and re.fullmatch('T[0-6]',c['id']) and c['cache'] in ('warm','cold'),'versions')
    need(r['milestone'] in ('PR','M0','M1','M2','M3','M4','M5','M6','RC') and c['workloadClass'] in ('common','extension'),'scope')
    need(type(r['comparison']['comparable'])==bool and r['gate']['outcome'] in ('pass','fail','incomplete','baseline'),'outcome')
    for k in ('seed','round','roundCount','sampleHz','warmupCount'):need(COUNT(c[k]),k)
    need(1<=c['round']<=c['roundCount']<=1000 and c['sampleHz']>0 and NUM(c['activeMs']) and c['activeMs']>0,'round')
    for k in ['resolutionPx','viewportCssPx']:need(type(dev[k])==list and len(dev[k])==2 and all(COUNT(x) and x>0 for x in dev[k]),k)
    need(all(NUM(dev[k]) and dev[k]>0 for k in ['observedHz','requestedHz','dpr']) and abs(dev['observedHz']-dev['requestedHz'])<=1,'refresh class')
    need(all(re.fullmatch('[0-9a-f]{40}|[0-9a-f]{64}',x) for x in [app['commit'],r['harnessCommit']]),'source hash')
    need(HEX(app['artifactSha256']) and app['instrumentation'] in ('stock','probe'),'app')
    for k in ['assetSha256','eventsSha256','equivalenceMapSha256','rulesetSha256','configSha256']:need(HEX(c[k]),k)
    need(isinstance(c['effectiveConfig'],dict) and digest(enc(c['effectiveConfig']))==c['configSha256'],'config')
    for key,filename in [('equivalenceMapSha256','equivalenceMap.json'),('rulesetSha256','rules.json')]:
        need(digest((root/filename).read_bytes())==c[key],key)
    eq=load(root/'equivalenceMap.json');entry=eq['cases'][c['id']+'-'+c['variant']]
    need(eq['protocolVersion']==1 and entry['assetSha256']==c['assetSha256'] and entry['eventsSha256']==c['eventsSha256'] and entry['seed']==c['seed'] and entry['workloadClass']==c['workloadClass'] and entry['configs'][app['version']]==c['configSha256'],'equivalence map')
    need(c['method'] in ('synthetic','host-trace','optical') and c['frameSource'] in ('callbackProxy','present','optical') and ((c['method']=='optical')==(c['frameSource']=='optical')),'method')
    files=evidence(root,r)
    if app['instrumentation']=='probe':need('probe' in files and app['probeSha256']==files['probe'][1],'probe mismatch')
    else:need(app['probeSha256'] is None and 'probe' not in files,'stock probe')
    raw=load(files['raw'][0]);failed=policy(r,files)
    if c['method']=='optical':
        need(m['opticalFps']>=480 and m['clockUncertaintyMs']>=1000/m['opticalFps'] and m['inputToDisplayMs'] and r['evidence']['visual'],'optical')
    else:
        calc,cuts=stats(raw['frames'])
        need(cuts==c['excluded'] and all(m[k]==v for k,v in calc.items()),'frame aggregates/exclusions')
        if c['frameSource']=='callbackProxy':need(m['presentCount'] is None,'callback cannot prove present')
        else:need(COUNT(m['presentCount']) and r['evidence']['trace'],'present proof')
    for name,v in m.items():
        if v is None:continue
        if name in DIST:
            if c['method']!='optical' and name in ('frameMs','interFrameJitterMs') and name not in raw['distributions']:continue
            need(v==summarize(raw['distributions'][name]),'bad '+name)
        elif name=='taskCounts':
            if any(x is not None for x in v.values()):need(all(COUNT(x) for x in v.values()) and v['gt8Ms']>=v['gt16_6Ms']>=v['gt50Ms'],'task counts')
        else:need(NUM(v) and (v>=0 or name in ('heapSlopeMiBMin','processSlopeMiBMin','thermalMaxC')),name)
    for k in ('hot4msBreaches','activeFrameCount','droppedCount','presentCount','missedDeadlines','retainedWorkers','retainedListeners','ackedOpsLost','duplicatedOps','stalePublishes'):
        need(m[k] is None or COUNT(m[k]),k)
    if m['hotCpuMs'] is not None:
        cpu=raw['distributions']['hotCpuMs']
        ids=raw['frameIds'];need(len(ids)==len(cpu),'attribution')
        need(m['hot4msBreaches']==len({tuple(i) for i,t in zip(ids,cpu) if t>=4}),'hot4')
    else:need(m['hot4msBreaches'] is None,'no CPU evidence')
    rules=load(root/'rules.json')
    for k in rules['required'][c['method']]:need(m[k] is not None,'required '+k)
    if standard(r):
        need(c['roundCount']==5 and c['sampleHz']==240 and c['activeMs']==60000 and c['cache']=='warm' and dev['requestedHz']==120 and not c['excluded'] and m['hotCpuMs'] and m['hotCpuMs']['n']>=m['activeFrameCount'],'standard coverage')
        if m['hot4msBreaches']>=2:failed.append('two hot frames')
    if r['gate']['outcome']=='fail' or r['gate']['failures']:failed.append('gate failure')
    return failed
def standard(r):
    c=r['case']
    return r['milestone'] in ('M2','M3','RC') and c['method']=='host-trace' and c['id']=='T0' and c['variant']=='ink-gate'

