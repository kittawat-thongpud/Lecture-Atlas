from gate import *
from PIL import Image
from pypdf import PdfReader
import unicodedata, re
def verify(rec):
    a=R/'fixtures';b=V/'build'/('second-'+str(rec['retries']))
    if a.exists():a=R/('fixtures-'+str(rec['retries']))
    rec['evidence_paths']=[str(a),str(b)]
    for d in [a,b]:
        log=R/('generator-'+d.name+'.log')
        rec['evidence_paths'].append(log.name)
        with log.open('wb') as out:subprocess.run([sys.executable,'harness/fixtures/generate.py',str(d)],stdout=out,stderr=subprocess.STDOUT,check=True,timeout=240)
    def hashes(root):return {p.name:sha(p) for p in sorted(root.iterdir())}
    proof=hashes(a)
    assert hashes(b)==proof
    idx=read(a/'manifest.json')['fixtures'];assert len(idx)==16
    for path in a.glob('*.json'):
        content=path.read_text('utf8')
        assert not re.search(r'(?i)(?:[A-Z]:[\\/]|@[\w.]+|20\d\d-\d\d-\d\dT|createdAt|updatedAt)',content)
        assert unicodedata.is_normalized('NFC',content)
        def reject(x):raise ValueError(x)
        obj=json.loads(content,parse_float=reject,parse_constant=reject)
        assert json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(',',':'))==content
        if path.name=='dense.json':assert len(obj)==10000 and all(len(x[1])==50 for x in obj)
        if path.name=='annotations.json':assert len(obj)==20480 and all(len(x[1])==50 for x in obj)
        del obj
    for key,digest in idx.items():
        m=read(a/(key+'.json'));assert digest==proof[key+'.json']
        assert m['seed']==44901+int(key[1])+100*m['variantIndex'] and m['eventSeed']==10000+m['seed']
        assert all(proof[k]==v for k,v in m['files'].items()) and proof[m['events']]==m['eventsSha256']
        if key.startswith('T0-'):assert m['inputPoints']=={'120':5760,'240':11520,'ink-gate':14400,'dot':60,'long':7200}[m['variant']]
        c=read(a/m['content'])
        if key.startswith('T2'):assert len(c['text'])==48 and len(c['equations'])==32 and c['gifAfter'][0]==[0,31,32,5000][m['variantIndex']]
        if key.startswith('T4'):assert len(c['cards'])==160 and len(c['links'])==320 and len(c['nested'])==3
        if key.startswith('T5'):assert m['commits']==300
        if key.startswith('T6'):assert len(c['rounds'])==60 and all(idx[k]==h for _,k,h in c['rounds'])
    for i in range(6):
        im=Image.open(a/f'motion{i}.gif');assert im.n_frames==60
        for j in range(60):
            im.seek(j);assert im.info['duration']==40 and im.disposal_method==2+j%2
    for i in range(4):assert Image.open(a/f'image{i}.png').size==(4096,3072)
    pdf=PdfReader(a/'slides.pdf')
    assert len(pdf.pages)==len(pdf.outline)==320 and not pdf.metadata.creation_date
    assert all(('/XObject' in p['/Resources'])==(i%2==0) for i,p in enumerate(pdf.pages,1))
    write(R/'fixture-hashes.json',proof)
    rec.update(fixtures=str(a),proof={'manifestSHA256':proof['manifest.json'],'files':len(proof),'variants':len(idx),'freshProcesses':2})
run(1,verify)
