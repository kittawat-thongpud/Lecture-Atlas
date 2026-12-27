"""Independent check of fixture integrity, playback order and callback backlog."""
from packet import fixtures,load,sha
PIN='35cfe8b7edab5f2282d843db7710bcb5d8aff97aedf52483ec46d8242602f6a1'
def fixture_check():
 index=fixtures/'manifest.json'
 assert sha(index)==PIN
 manifest=load(index)
 assert manifest['fixtureVersion']==manifest['protocolVersion']==1
 files=dict(manifest['assets'])
 for key,h in manifest['fixtures'].items():
  path=fixtures/(key+'.json')
  assert sha(path)==h,key
  meta=load(path)
  assert sha(fixtures/meta['events'])==meta['eventsSha256'],key
  for name,digest in meta['files'].items():
   assert files.setdefault(name,digest)==digest
 for name,h in files.items():assert sha(fixtures/name)==h,name
 return {'manifestSha256':PIN,'cases':len(manifest['fixtures']),'assets':len(files)}

def schedule(key,capture):
 meta=load(fixtures/(key+'.json'));events=load(fixtures/meta['events'])
 raw=capture['raw']
 times=[];actions=[];count=0
 for entry in events:
  at,op=entry[:2]
  if op=='ink':
   assert len(entry[2][1])==len(entry[3])
   times.extend(entry[3]);count+=len(entry[3])
  elif op=='camera':count+=(len(load(fixtures/'protocol.json')['camera'])-1)*120
  else:
   count+=1
   if op in ('erase','undo'):actions.append([op,at])
 assert count==raw['dispatched']==raw['planCount']
 assert sorted(times)==[a[0] for a in raw['arrivals']]
 assert all(t<=b<=e<=raw['elapsedUs'] and ok for t,b,e,ok in raw['arrivals'])
 assert all(t<=b<=e<=raw['elapsedUs'] for op,t,b,e in raw['actions'])
 assert sorted(actions,key=lambda a:a[1])==[a[:2] for a in raw['actions']]
 assert raw['drainUs']==raw['elapsedUs']-meta['activeUs']
 assert raw['frames'][-1][0]<=raw['elapsedUs']
 assert len(raw['calibration'])==481
 return {'plan':count,'inkSamples':len(times),'actions':len(actions),'callbacks':len(raw['frames']),
  'lateInkMaxMs':max([(b-t)/1000 for t,b,e,ok in raw['arrivals']],default=None)}

