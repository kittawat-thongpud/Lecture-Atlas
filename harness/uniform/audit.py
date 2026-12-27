"""Recheck a sealed C1 directory without touching a user's workspace or generating new samples."""
import argparse
from packet import *
from workload import schedule,fixture_check
def audit(anchor,review):
    inventory=load(anchor/'checksums.json')
    assert all(sha(anchor/p)==h for p,h in inventory.items())
    evidence={'fixtures':fixture_check(),'cases':{}}
    info=load(anchor/'summary.json')
    assert hashes()==info['probe']==load(anchor/'raw/freeze.json')
    eq=load(anchor/'equivalenceMap.json')
    assert eq['protocolId']==CLOCK['protocolId'] and eq['clockProtocolSha256']==hashes()['clock-protocol.json']
    assert eq['hostSha256']==hashes()['host.mjs'] and eq['probeSha256']==hashes()['probe.js']
    assert len(info['rows'])==len(channels)*len(keys)
    for c in channels:
        for key in keys:
            name=c+'-'+key
            doc=load(anchor/('C1-'+name+'.run.json'))
            raw=load(anchor/('C1-'+name+'.raw.json'))
            capture=load(anchor/'raw'/(name+'.json'))
            evidence['cases'][name]=schedule(key,capture)
            assert doc['case']['frameSource']=='callbackProxy' and doc['case']['method']=='synthetic'
            assert doc['app']['probeSha256']==eq['probeSha256'] and sha(anchor/'raw/freeze.json')==doc['harnessCommit']
            assert doc['case']['equivalenceMapSha256']==sha(anchor/'equivalenceMap.json')
            assert raw['physicalHardware']=='WAIVED_BY_USER' and raw['physicalStatus']=='NOT_TESTED'
            assert raw['hostSha256']==eq['hostSha256'] and raw['crossOriginIsolated'] and round(raw['resolution']*1000)==5
            assert all(raw[k]==v for k,v in capture['raw'].items())
            check_clock(raw)
            assert doc['device']['requestedHz']==CLOCK['nominalHz'] and doc['device']['observedHz']==raw['observedHz']
            assert abs(doc['device']['requestedHz']-raw['observedHz'])<=1
            assert eq['cases'][key]['semanticSha256']==load(fixtures/(key+'.json'))['semanticSha256']
            assert all(doc['metrics'][k] is not None for k in eq['requiredCommon'])
            assert raw['dispatched']==raw['planCount'] and not raw['issues'] and not raw['errors']
    assert len(info['jobs'])==6 and all(j['code']==0 and j['elapsed']<600 for j in info['jobs'])
    assert sum(j['elapsed'] for j in info['jobs'])<=3600
    assert diff(anchor,None,review)==0
    save(review/'playback.json',evidence)
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('anchor',type=Path)
    p.add_argument('review',type=Path)
    a=p.parse_args();audit(a.anchor,a.review)
