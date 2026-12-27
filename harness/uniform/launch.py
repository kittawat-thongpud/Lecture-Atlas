"""A shared, sealed driver, COOP/COEP and probe for both builds."""
import sys,os,subprocess,json,hashlib,time,concurrent.futures
from pathlib import Path
src=Path(__file__).resolve().parent
def hashes():
 return {n:hashlib.sha256((src/n).read_bytes()).hexdigest() for n in ['probe.js','host.mjs','driver.mjs','clock-protocol.json']}
def launch(dest,build,groups):
 dest.mkdir(parents=True,exist_ok=True)
 lock=dest/'freeze.json'
 if lock.exists():assert json.loads(lock.read_text())==hashes()
 else:lock.write_text(json.dumps(hashes(),sort_keys=True))
 os.environ['PROBE_SITE']=build
 def work(channel):
  for job in groups:
   stem=dest/(channel+'-'+job)
   start=time.monotonic()
   with stem.with_suffix('.log').open('xb') as log:
    try:code=subprocess.run(['node',str(src/'driver.mjs'),channel,str(dest),job,build],stdout=log,stderr=subprocess.STDOUT,timeout=600).returncode
    except subprocess.TimeoutExpired:code=2
   info=dict(channel=channel,job=job,code=code,elapsed=time.monotonic()-start)
   stem.with_suffix('.time.json').write_text(json.dumps(info))
   print(info,flush=True)
 with concurrent.futures.ThreadPoolExecutor(2) as pool:
  list(pool.map(work,['chrome'] if groups==['profile'] else ['chrome','msedge']))
if __name__=='__main__':launch(Path(sys.argv[1]),sys.argv[2],sys.argv[3:])
