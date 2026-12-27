from pathlib import Path
import os,json,hashlib,base64,subprocess,time
from datetime import datetime,timezone
src=Path(__file__).resolve().parent
root=Path(os.environ['ATLAS_REPORT'])
os.environ['ATLAS_FIXTURES']=json.loads((root/'G1.json').read_text())['fixtures']
out=root/'isolated';out.mkdir()
host=src/'isolated-host.mjs'
probe=(root/'retry-shards/probe-drain.js').read_text().replace('  const get=','''  if(!crossOriginIsolated)throw Error('COOP missing')
  let resolution=Infinity,prev=performance.now()
  for(let i=0;i<10000;i++){
    const at=performance.now()
    if(at>prev)resolution=Math.min(resolution,at-prev)
    prev=at
  }
  if(!(resolution>0 && resolution<0.1))throw Error('Clock resolution')
  const get=''').replace('return {frames,arrivals','return {resolution,crossOriginIsolated,frames,arrivals')
(out/'probe-isolated.js').write_bytes(probe.encode())
code=(src/'runner.mjs').read_text().replace("'./probe.js'","'data:text/javascript;base64,"+base64.b64encode(probe.encode()).decode()+"'").replace("'./host.mjs'","'./isolated-host.mjs'")
def digest(b):return hashlib.sha256(b).hexdigest()
freeze={'runner':digest(code.encode()),'probe':digest(probe.encode()),'driver':digest(Path(__file__).read_bytes()),'host':digest(host.read_bytes()),'previous':digest((root/'retry-shards/freeze.json').read_bytes())}
(out/'freeze.json').write_text(json.dumps(freeze,sort_keys=True))
start=time.monotonic()
stamp=datetime.now(timezone.utc).isoformat()
with (out/'msedge-2.log').open('x') as f:
    try:status=subprocess.run(['node','--input-type=module','-','msedge',str(out),'2'],cwd=src,input=code.encode(),stdout=f,stderr=subprocess.STDOUT,timeout=600).returncode
    except subprocess.TimeoutExpired:status=2
info=dict(channel='msedge',job='2',start=stamp,exitCode=status,wallSeconds=time.monotonic()-start)
(out/'msedge-2.json').write_text(json.dumps(info))
print(info)
