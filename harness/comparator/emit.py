"""Construct synthetic telemetry from captured callback traces; leave unmeasured fields null."""
from contract import *
def attached(root,file,role,end,method='synthetic'):
    return dict(path=file.name,mediaType='application/json' if file.suffix=='.json' else 'application/javascript',captureMethod=method,
                startUs=0,endUs=end,role=role,sha256=digest(file.read_bytes()))
def explain(r):
    r['missingReasons']={k:'unavailable for this capture method' for k in nulls(r)}
    if r['app']['version']=='0.4.49':
        r['missingReasons']['policySamples']='unsupported'
        if r['allocationTraceSha256'] is None:r['missingReasons']['allocationTraceSha256']='unsupported'
    return r
def emit(root,meta,raw,dev,app,harness,config,run,utc):
    r=deepcopy(TEMPLATE);c=r['case'];m=r['metrics']
    r.update(app=app,device=dev,runId=run,groupId='batch-'+run,harnessCommit=harness,measuredAtUtc=utc)
    r['gate'].update(ruleset='synthetic-v1',outcome='baseline')
    m['taskCounts']={k:None for k in m['taskCounts']}
    c.update({k:meta[k] for k in ('id','variant','seed','sampleHz','assetSha256','eventsSha256')})
    c.update(cache='warm',input='scripted-pen',method='synthetic',frameSource='callbackProxy',round=1,roundCount=1,warmupCount=1,activeMs=meta['activeUs']/1000,
        performancePreset='balanced',adaptivePreset='ink-first',workloadClass='common',effectiveConfig=config,configSha256=digest(enc(config)),
        rulesetSha256=digest((root/'rules.json').read_bytes()),equivalenceMapSha256=digest((root/'equivalenceMap.json').read_bytes()))
    calc,c['excluded']=stats(raw['frames']);m.update(calc)
    for k,v in raw.get('distributions',{}).items():
        if v:m[k]=summarize(v)
    if raw.get('heapMiB'):m['peakHeapMiB']=max(raw['heapMiB'])
    f=root/(run+'.raw.json');save(f,raw)
    r['evidence']['samples']=[attached(root,f,'raw',meta['activeUs'])]
    if app['instrumentation']=='probe':r['evidence']['trace']=[attached(root,root/'probe.js','probe',meta['activeUs'])]
    return explain(r)
