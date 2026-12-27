"""All M1 gates re-check earlier software assertions, including the current source graph."""
from gate import *
import time,re
def software(g):
    lock=read(V/'promotion-lock.json')
    assert lock['PROMOTION_LOCK']==LOCK and lock['stopBefore']=='M2'
    assert read(R/'G4.json')['exit_code']==2
    times={}
    for name,cmd in [('generated',['node','tools/generate.mjs','--check']),('lint',['node','tools/lint.mjs']),('strict',['node','node_modules/typescript/bin/tsc','-p','tsconfig.json']),('test',['node','--test','--test-reporter=tap',*[str(p) for p in sorted((V/'tests').glob('*.test.mjs'))]])]:
        p=R/(g['gate']+'-'+str(g['retries'])+'-'+name+'.log')
        g['evidence_paths'].append(p.name)
        start=time.monotonic()
        with p.open('wb') as f:
            result=subprocess.run(cmd,cwd=V,stdout=f,stderr=subprocess.STDOUT,timeout=300)
        times[name]=time.monotonic()-start
        if result.returncode:raise ValueError((p.name,p.read_text('utf8')[-900:]))
    text=p.read_text('utf8')
    passed=int(re.search(r'# pass (\d+)',text)[1])
    assert passed>0 and all('# '+k+' 0' in text for k in ['fail','cancelled','skipped','todo'])
    proof=dict(tests=passed,seconds=times,manifest=sha(V/'atlas-release.json'),generated=sha(V/'generated/integrity.json'),lock=LOCK)
    if g['gate'] in ('G7','G8'):
        a=read(V/'build/policy-report.json')
        assert a['combinations']==2592 and a['digest']==a['repeat'] and a['wallMs']<300000
        proof['policy']=a
        write(R/(g['gate']+'-policy.json'),a)
    g['proof']=proof
if __name__=='__main__':
    n=int(sys.argv[1]);assert n in (5,6,7)
    run(n,software)
