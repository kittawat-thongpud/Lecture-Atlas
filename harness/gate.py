"""Local gates. A new attempt requires a recorded independent recovery decision."""
import sys,json,os,subprocess,traceback,hashlib,datetime
from pathlib import Path
R=Path(os.environ['ATLAS_REPORT'])
V=Path(os.environ['ATLAS_V1'])
OLD=Path(os.environ['ATLAS_OLD'])
PIN='6f286dd2cfd67fe4aa838b50b6b74f9e56e70d95'
LOCK='M0_HARDWARE_PENDING'
MAX_GATES,MAX_RECOVERY_ATTEMPTS_PER_GATE,MAX_TOTAL_RECOVERY_LOOPS,MAX_PATCH_FILES_PER_RECOVERY=9,2,8,12
def read(p):return json.loads(p.read_text('utf-8-sig'))
def write(p,x):
    p.parent.mkdir(exist_ok=True,parents=True)
    p.write_text(json.dumps(x,ensure_ascii=False,indent=2,allow_nan=False)+'\n','utf8')
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def git(d,*args):return subprocess.check_output(['git','-C',str(d),*args],encoding='utf8').strip()
def run(n,fn):
    assert 0<n<MAX_GATES and not (R/'ESCALATION-REPORT.md').exists()
    name='G'+str(n); prior=read(R/f'G{n-1}.json')
    decisions=read(R/'recovery-decisions.json')
    assert len(decisions)<=MAX_TOTAL_RECOVERY_LOOPS
    assert prior['exit_code']==0 or (n==5 and prior['status']=='DEFERRED_PROVISIONAL' and prior['exit_code']==2)
    if n>=5:
        assert read(V/'promotion-lock.json')['PROMOTION_LOCK']==LOCK
        assert any(d['gate']=='G4' and d['classification']=='HARDWARE_DEFERRED_PROVISIONAL' for d in decisions)
    past=[d for d in decisions if d['gate']==name]
    assert len(past)<=MAX_RECOVERY_ATTEMPTS_PER_GATE and all(len(d['patch_files'])<=MAX_PATCH_FILES_PER_RECOVERY for d in past)
    path=R/f'{name}.json'
    if path.exists():
        assert read(path)['exit_code'] and len(past)==1+read(path)['retries']
        assert past[-1]['classification'] in ('DOC_OR_PATH_DRIFT','IMPL_OR_HARNESS_DEFECT')
    record=dict(gate=name,retries=len(past),failing_checks=[],evidence_paths=[],started=datetime.datetime.now(datetime.timezone.utc).isoformat())
    try:
        assert git(OLD,'rev-parse','HEAD')==PIN and not git(OLD,'status','--porcelain','-uall')
        assert git(V,'symbolic-ref','--short','HEAD')=='reforge/v1-prometheus'
        fn(record)
        code=2 if record['failing_checks'] else 0
    except Exception as err:
        record['failing_checks'].append(traceback.format_exc())
        code=2 if isinstance(err,(FileNotFoundError,TimeoutError)) else 1
    record.update(exit_code=code,status='NO-GO' if code else 'RECOVERED' if past else 'GO',
                  ended=datetime.datetime.now(datetime.timezone.utc).isoformat())
    if code:
        record['diff_stat']=git(V,'diff','--stat') or 'Unborn orphan worktree. Untracked inventory attached.'
        inv=R/f'{name}-files-{len(past)}.txt'
        inv.write_text(git(V,'status','--short','-uall'),'utf8')
        record['evidence_paths'].append(inv.name)
        write(R/f'{name}-failure-{len(past)}.json',record)
    write(path,record)
    if past:
        past[-1]['rerun']={'exit_code':code,'status':record['status']}
        write(R/'recovery-decisions.json',decisions)
    print(name,record['status'],record['failing_checks'] or record.get('proof',{}))
    sys.exit(code)
