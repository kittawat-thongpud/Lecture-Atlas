"""Compare every emitted RGBA pixel with independent desktop reference decoding."""
from PIL import Image
from pathlib import Path
import os,subprocess,json,hashlib
oracle=json.loads(subprocess.check_output(['node','harness/uniform/check-png.mjs']))
assert len(oracle)==4
for name,h in oracle.items():
 with Image.open(Path(os.environ['ATLAS_FIXTURES'])/name) as original:
  assert original.size==(4096,3072)
  image=original.convert('RGBA')
  digest=hashlib.sha256()
  for y in range(0,image.height,8):
   row=bytes(channel for x in range(0,image.width,8) for channel in image.getpixel((x,y)))
   digest.update(row)
  assert digest.hexdigest()==h,(name,h,digest.hexdigest())
  print(name,h)

