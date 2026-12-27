"""Retry whole affected shards only with a separate, frozen probe and bounded drain."""
from pathlib import Path
import time,os,subprocess,concurrent.futures,hashlib,json,base64,sys
from datetime import datetime, timezone
src=Path(__file__).resolve().parent
root=Path(os.environ['ATLAS_REPORT'])
os.environ['ATLAS_FIXTURES']=json.loads((root/'G1.json').read_text())['fixtures']
out=root/'retry-shards';out.mkdir(exist_ok=True)
probe=(src/'probe.js').read_text()
probe=probe.replace('const elapsedUs=now()',"""if(n!==plan.length)throw Error('Replay backlog not drained')
  await tick()
  frames.push([now(),hz,1,!document.hidden])
  const elapsedUs=now()""").replace('if(current>=stops)break',"""if(current>=stops && n===plan.length)break
    if(current>stops+420000000)throw Error('Drain timeout')""").replace('distributions:{},elapsedUs','distributions:{},elapsedUs,drainUs:Math.max(0,elapsedUs-stops)')
assert 'Drain timeout' in probe
file=out/'probe-drain.js'
if file.exists():assert file.read_bytes()==probe.encode()
else:file.write_bytes(probe.encode())
code=(src/'runner.mjs').read_text().replace("'./probe.js'","'data:text/javascript;base64,"+base64.b64encode(probe.encode()).decode()+"'")
def digest(b):return hashlib.sha256(b).hexdigest()
freeze={'runner':digest(code.encode()),'probe':digest(file.read_bytes()),'driver':digest(Path(__file__).read_bytes()),'original':digest((root/'capture/freeze.json').read_bytes())}
index=out/'freeze.json'
if index.exists():assert json.loads(index.read_text())==freeze
else:index.write_text(json.dumps(freeze,sort_keys=True))
def replay(pair):
    channel,job=pair.split(':')
    log=out/(channel+'-'+job+'.log')
    start=time.monotonic()
    stamp=datetime.now(timezone.utc).isoformat()
    with log.open('x') as f:
        try:status=subprocess.run(['node','--input-type=module','-',channel,str(out),job],cwd=src,input=code.encode(),stdout=f,stderr=subprocess.STDOUT,timeout=600).returncode
        except subprocess.TimeoutExpired:status=2
    info=dict(channel=channel,job=job,start=stamp,exitCode=status,wallSeconds=time.monotonic()-start)
    log.with_suffix('.json').write_text(json.dumps(info))
    print(info,flush=True)
with concurrent.futures.ThreadPoolExecutor(2) as pool:list(pool.map(replay,sys.argv[1:]))
