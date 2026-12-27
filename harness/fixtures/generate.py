"""Protocol 1. All coordinates and timestamps are relative fixed-point integers."""
from pathlib import Path
from math import sin,cos,pi,floor
import hashlib,sys,json,unicodedata
from media import create

out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=False)
def digest(f):
    with f.open('rb') as src:return hashlib.file_digest(src,'sha256').hexdigest()
def canonical(x):
    return unicodedata.normalize('NFC',json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)).encode()
def save(name,x):
    b=canonical(x);(out/name).write_bytes(b)
    return hashlib.sha256(b).hexdigest()
def rng(x):
    while True:
        x ^= (x<<13)&0xffffffff
        x ^= x>>17
        x ^= (x<<5)&0xffffffff
        yield x/2**32
def fixed(x):
    return floor(x+.5) if x>=0 else -floor(.5-x)
def stroke(j,n,stream):
    x=80+1400*next(stream);y=120+840*next(stream)
    points=[]
    for i in range(n):
        s=i/max(n-1,1)
        points.append([fixed((x+320*s)*1024),fixed((y+60*sin(4*pi*s+j))*1024),fixed((.15+.8*sin(pi*s))*65535),fixed(30000*cos(2*pi*s)),0])
    return [j%5,points]
protocol=dict(protocolVersion=1,fixtureVersion=1,algorithm='xorshift32',logicalSize=[1920,1080],
    tools=['ball','fountain','pencil','brush','highlighter'],palette=['#202236','#5036ac','#347888','#be3158','#efbe18'],
    pointScale=[1024,1024,65535,1000,1000],camera=[[0,0,0,100],[2000,640,0,100],[4000,640,0,400],[6000,640,360,400],[8000,640,360,100],[10000,0,0,100]],
    generatorSha256={p.name:digest(p) for p in [Path(__file__),Path(__file__).with_name('media.py')]},
    toolchain={n:digest(Path(__file__).resolve().parents[1]/n) for n in ('package-lock.json','requirements.lock')})
create(out)
media={p.name:digest(p) for p in sorted(out.iterdir())}
specHash=save('protocol.json',protocol)
def pack_strokes(name,seed,count):
    stream=rng(seed)
    with (out/name).open('wb') as f:
        f.write(b'[')
        for j in range(count):
            if j:f.write(b',')
            f.write(canonical(stroke(j,50,stream)))
        f.write(b']')
    return digest(out/name)
dense=pack_strokes('dense.json',44902,10000)
annotations=pack_strokes('annotations.json',44904,320*64)
index={}
def emit(t,label,idx=0,hz=240):
    case='T'+str(t);key=case+'-'+label;seed=44901+t+idx*100
    files={'protocol.json':specHash}; data={};events=[];stream=rng(seed+10000)
    count=dict(pages=1,points=0,strokes=0,media=0,refs=0)
    def ink(start,duration,length,cycle=None):
        period=cycle or length
        for k in range(0,duration*hz,period):
            j=sum(1 for e in events if e[1]=='ink')
            events.append([start*1000000+fixed(k*1000000/hz),'ink',stroke(j,length,stream),[start*1000000+fixed((k+i)*1000000/hz) for i in range(length)]])
    def camera(start,duration):
        for s in range(start,start+duration,10):events.append([s*1000000,'camera',10000])
    if t in (1,2,5):
        files['dense.json']=dense;count.update(points=500000,strokes=10000)
    if t==0:
        if idx==0:ink(0,60,hz*4//5,hz)
        elif idx==1:ink(0,60,48)
        elif idx==2:ink(0,60,1,hz)
        else:ink(0,30,hz*30)
    if t==1:
        ink(0,20,48);camera(20,20)
        for j in range(10):
            events.extend([[(40+j)*1000000,'erase',[[10,10],[1850,980]]],[(40+j)*1000000+750000,'undo']])
        ink(50,10,48)
    if t==2:
        for k in media:
            if k.startswith(('image','motion')):files[k]=media[k]
        data.update(gifAfter=[(0,31,32,5000)[idx]+800*j for j in range(6)],
          equations=[f'x^{j+1} + y = {j}' for j in range(32)],text=[f'Lecture สวัสดี 中文 {j}' for j in range(48)])
        count['media']=10;ink(0,20,48);camera(20,20);ink(40,20,48)
    if t==3:
        files.update({'annotations.json':annotations,'slides.pdf':media['slides.pdf']})
        count.update(pages=320,strokes=20480,points=1024000,media=160)
        events.extend([[i*100000,'page',i+1] for i in range(200)])
        events.extend([[(20+2*i)*1000000,'page',n] for i,n in enumerate([1,80,160,240,320]*2)])
        camera(40,20);ink(40,20,48)
    if t==4:
        files.update({k:media[k] for k in ('motion0.gif','motion1.gif','slides.pdf')})
        data=dict(cards=[[i,['canvas','pdf','note','html'][i%4],i%16*260,i//16*180] for i in range(160)],
          links=[[i,(i+k)%160] for i in range(160) for k in (1,16)],nested=[['board','child'],['child','leaf'],['leaf','board']],
          direct='motion0.gif',ref=[0,'motion1.gif'])
        count.update(refs=160,media=2)
        camera(0,20)
        for i in range(5):
            events.append([(20+4*i)*1000000,'enter',0]);ink(21+4*i,1,48);events.append([(23+4*i)*1000000,'back'])
        events.extend([[40000000,'enter',3],[45000000,'back'],[48000000,'board','child'],[52000000,'board','leaf'],[56000000,'board','board']])
    if t==5:
        ink(0,60,48);data.update(peerMs=150,duplicateEvery=10)
        events.extend([[j*1000000,'thumbnails',50] for j in range(0,60,5)])
        if idx:events.extend([[30000000,'hidden'],[31000000,'resume']])
    if t==6:
        keys=['T0-240','T1-main','T2-0','T3-main','T4-main','T5-main']
        data['rounds']=[[j,keys[j%6],index[keys[j%6]]] for j in range(60)]
        events=[[i*60000000,'open',k] for i,k,h in data['rounds']]
        if idx==0:events.extend([[i*60000000,a] for i,a in [(10,'offline'),(10,'peer-edit'),(15,'online'),(25,'quota'),(35,'kill')]])
    events.sort(key=lambda x:x[0])
    content=key+'.content.json';eventName=key+'.events.json'
    files[content]=save(content,data)
    semantic=dict(counts=count,key=key,files=files)
    manifest=dict(id=case,variant=label,variantIndex=idx,fixtureVersion=1,protocolVersion=1,sampleHz=hz,seed=seed,eventSeed=seed+10000,
        activeUs=(3600 if t==6 else 60)*1000000,content=content,files=files,events=eventName,eventsSha256=save(eventName,events),
        assetSha256=hashlib.sha256(canonical(files)).hexdigest(),semanticSha256=hashlib.sha256(canonical(semantic)).hexdigest(),counts=count,
        inputPoints=sum(len(e[2][1]) for e in events if e[1]=='ink'),commits=sum(e[1]=='ink' for e in events))
    index[key]=save(key+'.json',manifest)
emit(0,'120',0,120);emit(0,'240')
for i,n in enumerate(('ink-gate','dot','long'),1):emit(0,n,i)
emit(1,'main')
for i in range(4):emit(2,str(i),i)
emit(3,'main');emit(4,'main');emit(5,'main');emit(5,'hidden',1);emit(6,'fault');emit(6,'continuous',1)
save('manifest.json',dict(protocolVersion=1,fixtureVersion=1,assets=media,fixtures=index))
