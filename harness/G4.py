from gate import *
import shutil
def audit(g):
    prior=Path(os.environ['ATLAS_PRIOR'])
    kit=V/'harness/hardware-kit'
    dest=R/'hardware';dest.mkdir(exist_ok=True)
    p=Path(read(prior/'S1/result.json')['proof']['preflight'])/'published'
    provenance=prior/'S1/run-0/provenance.json'
    assert read(provenance)['commit']==PIN
    shutil.copyfile(provenance,dest/provenance.name)
    for asset in read(provenance)['files']:
        if asset['name'].endswith(('.apk','.zip')):
            target=dest/asset['name']
            assert sha(p/target.name)==asset['sha256']
            shutil.copyfile(p/target.name,target)
            assert sha(target)==asset['sha256']
    session=dest/'captures';session.mkdir(exist_ok=True)
    raw=dest/'inventory.json';log=dest/'adb.log'
    g['evidence_paths']+=['hardware/inventory.json','hardware/adb.log']
    with raw.open('wb') as stream,log.open('wb') as err:
        subprocess.run(['pwsh','-NoProfile','-File',str(kit/'Capture.ps1'),'Audit',str(dest),str(session)],stdin=subprocess.DEVNULL,stdout=stream,stderr=err,check=True,timeout=45)
    g['proof']=read(raw)
    write(dest/'audit.json',g['proof'])
    write(dest/'kit.json',{p.name:sha(p) for p in kit.iterdir() if p.is_file()})
    g['evidence_paths']+=['hardware/audit.json','hardware/kit.json','hardware/provenance.json',str(kit)]
    g['M0_HARDWARE_GATE']='INCOMPLETE'
    g['failing_checks']+=['No verified Windows 120 Hz interactive stock run with isolated WebView2 and trace',
                         'No physical Android stylus run with verified package, refresh rate and trace',
                         'No synchronized 480+ fps optical measurements']
if __name__=='__main__':run(4,audit)
