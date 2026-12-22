# Package the current canonical addon source without rebuilding legacy geometry.
from pathlib import Path
import json, zipfile, subprocess
root=Path(__file__).resolve().parent.parent
addon=root/'addon'
bp=addon/'XiyiSantana_BP';rp=addon/'XiyiSantana_RP'
def read(p):return json.loads(p.read_text(encoding='utf-8'))
bm=read(bp/'manifest.json');rm=read(rp/'manifest.json')
version=bm['header']['version'];assert version==rm['header']['version']
assert (root/'source/santana-runtime.js').read_bytes()==(bp/'scripts/main.js').read_bytes(), 'sync runtime mirror first'
for p in addon.rglob('*.json'):read(p)
for pack in (bm,rm):
 for mod in pack['modules']:assert mod['version']==version
for dep in bm['dependencies']:
 if 'uuid' in dep:assert dep['uuid']==rm['header']['uuid'] and dep['version']==version
dist=root/'dist';dist.mkdir(exist_ok=True)
dest=dist/('XiyiVehicles-Core-' + '.'.join(map(str,version)) + '.mcaddon')
with zipfile.ZipFile(dest,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 for p in sorted(addon.rglob('*')):
  if p.is_file():z.write(p,p.relative_to(addon).as_posix())
with zipfile.ZipFile(dest) as z:assert z.testzip() is None
print(dest)
