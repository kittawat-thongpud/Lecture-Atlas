"""Fail closed on old runtime code, identifiers, unresolved libraries and artifact drift."""
import hashlib,io,json,re,sys,subprocess,zipfile,shutil
from pathlib import Path
def read(p):return json.loads(Path(p).read_bytes().decode('utf-8-sig'))
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def audit(out):
 d=Path(out);meta=read('atlas-release.json');apk=d/'Prometheus-debug.apk';package=d/'Prometheus-windows-x64.zip'
 android=read('generated/android.json');win=read('generated/windows.json')
 ban=re.compile(rb':shared\b|WorkspaceStore|ArchiveActivity|OPEN_ARCHIVE|Previous workspace library|sqlite',re.I)
 files={}
 def scan(name,data):
  for binary in (data,data.replace(b'\0',b'')):
   token=ban.search(binary)
   assert not token,(name,token.group())
  files[name]=hashlib.sha256(data).hexdigest()
 for p in ['src','site','windows','android','.github/workflows']:
  for f in Path(p).rglob('*'):
   if f.is_file() and 'build' not in f.parts and '.gradle' not in f.parts:scan(str(f),f.read_bytes())
 for p in ['build.gradle','settings.gradle','gradle.properties','package.json','package-lock.json','atlas-release.json','tools/site.mjs','tools/windows.ps1']:
  scan(p,Path(p).read_bytes())
 for fn in ('gradle.log','msbuild.log'):
  f=d/fn;scan(fn,f.read_bytes())
  assert 'FAILED' not in f.read_text(encoding='utf8',errors='replace')
 assert 'BUILD SUCCESSFUL' in (d/'gradle.log').read_text(encoding='utf8')
 assert '0 Warning(s)' in (d/'msbuild.log').read_text(encoding='utf8')
 shutil.copyfile('android/build/outputs/apk/debug/android-debug.apk',apk)
 for a,site in [(apk,'assets/'),(package,'site/')]:
  with zipfile.ZipFile(a) as z:
   for n in z.namelist():
    data=z.read(n)
    scan(a.name+'/'+n,data)
    if n.endswith('.jar'):
     with zipfile.ZipFile(io.BytesIO(data)) as jar:
      for member in jar.namelist():scan(n+'/'+member,jar.read(member))
   if a==apk:assert 'classes.dex' in z.namelist() and 'AndroidManifest.xml' in z.namelist()
   else:
    assert json.loads(z.read('windows.json'))==win
    assert 'Atlas.exe' in z.namelist() and 'Launch.jar' in z.namelist()
   for f in Path('build/site').rglob('*'):
    if f.is_file():assert z.read(site+f.relative_to('build/site').as_posix())==f.read_bytes(),str(f)
 aapt=shutil.which('aapt');assert aapt
 def dump(kind,tail):
  b=subprocess.check_output([aapt,'dump',kind,str(apk),*tail]);scan(kind,b);(d/(kind+'.txt')).write_bytes(b);return b.decode()
 badging=dump('badging',[]);manifest=dump('xmltree',['AndroidManifest.xml'])
 assert ("name='%s' versionCode='%s' versionName='%s'"%(android['applicationId'],meta['buildSerial'],meta['version'])) in badging
 assert re.search(r'android:allowBackup\([^)]*\)=\(type 0x12\)0x0\b',manifest)
 assert android['authority'] in manifest and 'ExportProvider' in manifest and '.MainActivity' in manifest
 smoke=read(d/'windows-smoke.json')
 assert smoke['markerIntact'] and smoke['reparseRefused'] and smoke['collisions']>=5 and smoke['--test-read']['version'].endswith(meta['version'])
 audit=dict(manifest=digest(Path('atlas-release.json')),android=android,windows=win,smoke=smoke,files=len(files),findings=[],sha256={a.name:digest(a) for a in [apk,package]})
 (d/'audit-files.json').write_text(json.dumps(files,indent=2))
 (d/'audit.json').write_text(json.dumps(audit,indent=2))
 print('retirement audit clean',len(files),audit['sha256'])
if __name__=='__main__':audit(sys.argv[1])
