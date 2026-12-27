"""Consolidated, read-only replay of sealed evidence. There is no transition to M2."""
from gate import *
from software import software
import G3,zipfile
from tests import suite
from compare import diff
from handoff import publish
def verify(g):
    root=Path(os.environ['ATLAS_PIN']);prior=Path(os.environ['ATLAS_PRIOR'])
    checkpoints=[read(R/f'G{i}.json') for i in range(8)]
    assert [a['exit_code'] for a in checkpoints]==[0,0,0,0,2,0,0,0]
    assert sha(prior/'SHA256SUMS')==checkpoints[0]['preparationManifest']=='9fd5a750e137f967a8159e11c80baccc4ffd480ee24d647f8cfe03b738c14e48'
    folder=R/('validation-'+str(g['retries']))
    folder.mkdir()
    g['evidence_paths']+=[folder.name,'synthetic-files.json','source-sha256.json','prometheus-source.zip','ledger.json','GATE-LEDGER.md','USER-GEMINI-HANDOFF.md']
    for ref in ['HEAD','refs/tags/v0.4.49','refs/tags/v0.4.49-legacy','refs/heads/legacy/v0.4']:
        assert git(root,'rev-parse',ref+'^{commit}')==PIN
    assert git(OLD,'symbolic-ref','--short','HEAD')=='legacy/v0.4'
    assert not git(V,'ls-files') and git(V,'branch','--show-current')=='reforge/v1-prometheus'
    assert not git(V,'branch','--list','reforge/v1-prometheus')
    assert not any((V/d).exists() for d in ['web','app','desktop','shared','src/L3','src/L4','src/L5'])
    assert sha(R/'atlas-legacy.bundle')==checkpoints[0]['bundle']
    with (folder/'bundle.log').open('wb') as log:
        subprocess.run(['git','bundle','verify',str(R/'atlas-legacy.bundle')],cwd=OLD,check=True,stdout=log,stderr=log,timeout=90)
    for p in read(R/'design.json'):
        relative=Path('docs/vnext-architecture')/p['name']
        assert sha(V/relative)==sha(root/relative)==p['sha256']
    original=read(R/'fixture-hashes.json')
    assert len(original)==70 and original['manifest.json']==checkpoints[1]['proof']['manifestSHA256']
    generated=folder/'third'
    with (folder/'regenerate.log').open('wb') as log:
        subprocess.run([sys.executable,'harness/fixtures/generate.py',str(generated)],check=True,stdout=log,stderr=log,timeout=240)
    for directory in (Path(checkpoints[1]['fixtures']),Path(checkpoints[1]['evidence_paths'][1]),generated):
        assert {p.name:sha(p) for p in directory.iterdir()}==original
    count=suite(folder/'comparator')
    assert count==checkpoints[2]['proof']['tests']
    G3.integrity()
    assert sha(R/'synthetic-files.json')==checkpoints[3]['proof']['freeze'] and G3.files()==read(R/'synthetic-files.json')
    assert G3.samples()==read(G3.B/'sample-index.json') and G3.web()==read(G3.B/'web-map.json')
    assert diff(G3.B,None,folder/'baseline')==0
    assert read(folder/'baseline/diff.json')['counts']=={'baseline':14}
    stats=read(R/'synthetic-summary.json')
    assert len(stats['rows'])==14 and len(stats['timing']['jobs'])==8
    for row in stats['rows']:
        raw=read(R/row['source']/(row['id']+'.json'))['raw']
        assert raw==read(G3.B/(row['id']+'.raw.json'))
        envelope=read(G3.B/(row['id']+'.run.json'))
        assert envelope['case']['frameSource']=='callbackProxy' and envelope['case']['method']=='synthetic'
        assert envelope['app']['commit']==PIN and envelope['app']['artifactSha256']==sha(G3.B/'web-map.json')
        assert raw['planCount']==raw['dispatched']==row['dispatched'] and not raw['errors'] and not raw['issues']
        for key in ['frameMs','interFrameJitterMs','peakHeapMiB','droppedPct','legacySpreadMs']:
            assert row[key]==envelope['metrics'][key]
    hw=R/'hardware'
    assert read(hw/'audit.json')==checkpoints[4]['proof']==read(hw/'inventory.json')
    for filename,h in read(hw/'kit.json').items():assert sha(V/'harness/hardware-kit'/filename)==h
    for a in read(hw/'provenance.json')['files']:
        if a['name'].endswith(('.apk','.zip')):assert sha(hw/a['name'])==a['sha256']
    assert checkpoints[4]['status']=='DEFERRED_PROVISIONAL' and checkpoints[4]['M0_HARDWARE_GATE']=='INCOMPLETE'
    assert read(V/'promotion-lock.json')['allow']==['G5','G6','G7','G8-verification-only']
    decisions=read(R/'recovery-decisions.json')
    for d in decisions:
        f=read(R/d['packet'])
        assert f['gate']==d['gate'] and f['exit_code'] in [1,2] and f['failing_checks'] and f['evidence_paths'] and f['diff_stat']
        assert d['rerun']!='pending' and len(d['patch_files'])<=MAX_PATCH_FILES_PER_RECOVERY
    assert all(sum(d['gate']==c['gate'] for d in decisions)<=MAX_RECOVERY_ATTEMPTS_PER_GATE for c in checkpoints)
    software(g)
    proof=g['proof']
    assert proof['tests']==checkpoints[7]['proof']['tests'] and proof['policy']['digest']==checkpoints[7]['proof']['policy']['digest']
    assert proof['manifest']==checkpoints[5]['proof']['manifest']
    runtime={f.relative_to(V).as_posix():len(f.read_text('utf8').splitlines()) for f in (V/'src').rglob('*.ts') if 'generated' not in f.parts}
    assert max(runtime.values())<=400
    elapsed=proof['seconds']['test']
    total=sum(j['wallSeconds'] for j in stats['timing']['jobs'])/60+elapsed/60
    assert total<65 and elapsed<300 and all(j['wallSeconds']<600 for j in stats['timing']['jobs'])
    names=git(V,'ls-files','--others','--exclude-standard').splitlines()
    sources={n:sha(V/n) for n in names}
    write(R/'source-sha256.json',sources)
    archive=R/'prometheus-source.zip'
    with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED) as z:
        for n in names:z.write(V/n,n)
    with zipfile.ZipFile(archive) as z:
        assert {n:hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist()}==sources
    proof.update(comparator=count,verifiedTraces=len(stats['rows']),fixtureCopies=3,maxRuntimeLines=max(runtime.values()),
        softwareAndBenchmarkMinutes=total,sourceSha256=sha(archive),handwritten=runtime)
    assert git(OLD,'status','--porcelain','-uall')=='' and not git(root,'diff','--name-only',PIN,'--','web','app','desktop','shared')
    publish(checkpoints,g,stats,decisions)
if __name__=='__main__':run(8,verify)
