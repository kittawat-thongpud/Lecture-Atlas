from gate import *
sys.path.insert(0,str(V/'harness/comparator'))
from tests import suite
def go(r):
    p=R/('comparator-'+str(r['retries']))
    r['evidence_paths']=[str(p)]
    r['proof']=dict(tests=suite(p),exitCodes=[0,1,2])
run(2,go)
