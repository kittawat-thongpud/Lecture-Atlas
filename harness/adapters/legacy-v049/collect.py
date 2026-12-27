"""Run both Chromium channels side by side. Shards within each channel are serial."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import subprocess,json,time,os,hashlib,shutil,sys
from datetime import datetime,timezone
src=Path(__file__).resolve().parent
sys.path.insert(0,str(src.parents[1]/'comparator'))
from contract import load,save,enc,digest
root=Path(os.environ['ATLAS_REPORT'])
assert load(root/'G2.json')['exit_code']==0
f=Path(load(root/'G1.json')['fixtures'])
os.environ['ATLAS_FIXTURES']=str(f)
out=root/'capture'
out.mkdir()
base=root/'baseline';base.mkdir()
keys=['T0-120','T0-240','T1-main','T2-0','T3-main','T4-main','T5-main']
config={'version':'0.4.49','profile':'fresh stock','viewport':[1280,720],'syntheticInput':'scripted-pen'}
save(base/'configuration.json',config)
eq={'protocolVersion':1,'cases':{},'basis':'common neutral inputs','adapter':{
    'coordinates':'fixed1024 to normalized 4096 and pressure 255. Tilt retained on pencil. Board links use native pairs.',
    'clock':'callbacks in a warm headless view. Pre-run idle callback cadence only. No physical refresh claim.',
    'camera':'wheel deltas replayed at planned times. Actual zoom bounded by legacy settings.',
    'T3':'Native previous/next and reopen at page jumps. Canvas tools map to PDF Pen or Highlighter.',
    'T4':'160 instances share four source documents. Scripted traversal opens the two nested Boards and returns, because native nested links are unsupported.',
    'T5':'Native preview queue and catalog reads. Peer simulation only. No remote sync, WAL or hidden variant in PR profile.',
    'unsupported':['physical presentation','optical','thread CPU','v1 policy and allocation traces','hardware button input','legacy layer submit timing']}}
for key in keys:
    m=load(f/(key+'.json'))
    eq['cases'][key]={k:m[k] for k in ('assetSha256','eventsSha256','seed','semanticSha256','sampleHz')}
    eq['cases'][key].update(configs={'0.4.49':digest(enc(config))},workloadClass='common')
save(base/'equivalenceMap.json',eq)
save(base/'rules.json',{'required':{'synthetic':['frameMs','interFrameJitterMs','legacySpreadMs','peakHeapMiB','droppedPct'],'host-trace':['frameMs','hotCpuMs','submitMs'],'optical':['inputToDisplayMs','opticalFps']},'protocolVersion':1})
shutil.copyfile(src/'probe.js',base/'probe.js')
save(out/'freeze.json',{file.name:digest(file.read_bytes()) for file in [*base.iterdir(),*src.glob('*.mjs'),src/'collect.py']})
def series(channel):
    jobs=[]
    for job in ['0','1','2','leak']:
        start=time.monotonic();stamp=datetime.now(timezone.utc).isoformat()
        with (out/f'{channel}-{job}.log').open('w') as log:
            status=subprocess.run(['node',str(src/'runner.mjs'),channel,str(out),job],stdout=log,stderr=subprocess.STDOUT,timeout=600).returncode
        jobs.append(dict(channel=channel,job=job,start=stamp,exitCode=status,wallSeconds=time.monotonic()-start))
        save(out/(channel+'-timings.json'),jobs)
        print(jobs[-1],flush=True)
    return jobs
start=time.monotonic()
with ThreadPoolExecutor(2) as pool:
    jobs=sum(pool.map(series,['chrome','msedge']),[])
save(out/'timings.json',dict(jobs=jobs,wallSeconds=time.monotonic()-start,runnerMinutes=sum(x['wallSeconds'] for x in jobs)/60))
