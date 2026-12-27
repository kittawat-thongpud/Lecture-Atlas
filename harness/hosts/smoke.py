import os,sys,json,hashlib,subprocess,zipfile,tempfile
from pathlib import Path
def run(d):
 d=Path(d).resolve()
 ids=json.loads(Path('generated/windows.json').read_bytes())
 with tempfile.TemporaryDirectory(prefix='atlas-host-',ignore_cleanup_errors=True) as temp:
  base=Path(temp).resolve()
  root=base/'pack'
  with zipfile.ZipFile(d/'Prometheus-windows-x64.zip') as package:package.extractall(root)
  legacy=base/'legacy';data=base/'next'
  legacy.mkdir();data.mkdir()
  sentinel=legacy/'marker';sentinel.write_bytes(os.urandom(32))
  digest=hashlib.sha256(sentinel.read_bytes()).hexdigest()
  (data/'.disposable-host-probe').touch()
  def launch(mode,code,location,old=legacy):
   env={**os.environ,ids['profile']:str(location),'LECTURE_BOARD_DATA_DIR':str(old)}
   cmd=[root/'runtime/bin/java.exe','-jar',root/'Launch.jar',mode]
   test=subprocess.run(cmd,cwd=root,env=env,timeout=90,creationflags=subprocess.CREATE_NO_WINDOW)
   log=data/'launch-error.log'
   assert test.returncode==code,(mode,location,test.returncode,log.read_text() if log.exists() else None)
  report={}
  for mode in ['--test-write','--test-read']:
   launch(mode,0,data)
   q=json.loads((data/(mode+'.json')).read_bytes())
   assert q['origin']=='https://'+ids['origin']+'/index.html' and q['bytes']>0 and Path(q['profile'])==data
   image=(data/'export.png').read_bytes()
   assert image.startswith(b'\x89PNG') and len(image)==q['bytes']
   (d/(mode+'.png')).write_bytes(image);report[mode]=q
  for loc in (legacy,base,legacy/'child',data/'..'/'legacy'):
   launch('--collision',21,loc)
  assert hashlib.sha256(sentinel.read_bytes()).hexdigest()==digest and list(legacy.iterdir())==[sentinel]
  junction=Path(os.environ['SystemDrive']+'/Users/Default User')
  assert junction.is_junction()
  launch('--collision',21,data,junction)
  link=Path(os.environ['SystemDrive']+'/Users/All Users')
  assert link.is_symlink()
  launch('--collision',21,data,link)
  assert hashlib.sha256(sentinel.read_bytes()).hexdigest()==digest and list(legacy.iterdir())==[sentinel]
  report.update(collisions=6,reparseRefused=True,markerIntact=True)
  (d/'windows-smoke.json').write_text(json.dumps(report,indent=2))
  print('WebView2 launch write read export isolation OK')
if __name__=='__main__':run(sys.argv[1])
