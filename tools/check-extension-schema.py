"""Offline checks for the reviewed catalog and extension registry."""
from pathlib import Path
from decimal import Decimal
from copy import deepcopy
import json,sys
from jsonschema import Draft202012Validator as Schema

def unique(pairs):
    result = dict(pairs)
    assert len(pairs) == len(result)
    return result

def load(path):
    return json.loads(Path(path).read_bytes(), object_pairs_hook=unique)

folder = Path("docs/vnext-architecture")
schema = load(folder / "plugin-platform/plugin-manifest.schema.example.json")
Schema.check_schema(schema)
validator = Schema(schema)
scopes = load(folder / "config-schema.example.json")["examples"][0]["scopeOrder"]
registry = schema["x-atlas-registry"]
limits = {r["key"]:r for r in registry}
assert len(limits) == len(registry) >= 50

def semantic(record):
    order = record["inheritableScopes"]
    assert order == [scope for scope in scopes if scope in order]
    if record["type"] == "enum":
        assert record["default"] in record["options"]
    elif record["type"] in ("number","integer"):
        lo,hi,step,value = [Decimal(str(record[k])) for k in ("min","max","step","default")]
        assert lo <= value <= hi and step > 0 and (value-lo)%step == (hi-lo)%step == 0

def validate(m):
    validator.validate(m)
    for group,key in [("settings","key"),("contributions","id")]:
        items = m.get(group,[])
        assert len(items)==len({x[key] for x in items})
    for item in m.get("settings",[]): semantic(item)
    assert sum(len(m.get(k,[])) for k in ("settings","contributions"))<=limits["maxDescriptors"]["default"]
    assert len(json.dumps(m).encode())<=limits["maxManifestBytes"]["default"]

for record in registry: semantic(record)
for m in schema["examples"]: validate(m)
for f in sorted(Path("packages").glob("*/manifest.json")): validate(load(f))
def builtins(folder):
    from hashlib import sha256
    ids=set()
    for name in ("laser","tape","focus","study"):
        m=load(folder/(name+".manifest.json"))
        validate(m)
        assert m["id"] not in ids
        ids.add(m["id"])
        entry=folder/(name+(".json" if m["kind"]=="html-widget" else ".mjs"))
        assert sha256(entry.read_bytes()).hexdigest()==m["digest"]
    print("All four local bundles match schema, semantics and content digest")
if "--builtins" in sys.argv: builtins(Path("build/site"))
laser, widget = schema["examples"]
validate(dict(widget,widgetType="timer"))
enum = dict(laser["settings"][-1],type="enum",key="pattern",options=["stripe","solid"],default="solid")
validate(dict(laser,settings=[enum]))
for bad in [dict(laser,settings=[dict(enum,default="other")]),dict(laser,settings=[dict(enum,options=["solid","solid"])]),
            dict(laser,settings=[dict(laser["settings"][-1],default="#aaa")]),dict(laser,settings=[enum,enum]),
            dict(widget,capabilities=["network.egress"]),dict(widget,widgetType="script"),dict(laser,raw=True)]:
    try: validate(bad)
    except Exception: continue
    raise AssertionError(bad)
print("Draft 2020-12 and semantic checks passed", len(registry), "limits")
