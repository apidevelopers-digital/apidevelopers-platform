#!/usr/bin/env python3
import hashlib, json, base64
from pathlib import Path
p=Path(__file__).resolve().parent
expected={}
for line in (p/'SHA256SUMS').read_text().splitlines():
    digest,name=line.split('  ',1)
    f=p/name
    assert not Path(name).is_absolute() and '..' not in Path(name).parts
    assert f.is_file() and not f.is_symlink()
    assert hashlib.sha256(f.read_bytes()).hexdigest()==digest, name
    assert name not in expected
    expected[name]=digest
assert all(not f.is_symlink() for f in p.rglob('*'))
assert {f.relative_to(p).as_posix() for f in p.rglob('*') if f.is_file()}==set(expected)|{'SHA256SUMS'}, 'UNEXPECTED_FILES'
lock=(p/'app/package-lock.json').read_bytes()
assert hashlib.sha256(lock).hexdigest()=='bba4b4b9b57763de63f47ca11b1ceed003e282713942280db16908bf61bab543'
count=0
unique=set()
for name,v in json.loads(lock)['packages'].items():
    if not name: continue
    assert v['resolved'].startswith('https://registry.npmjs.org/') and not v.get('link')
    alg,enc=v['integrity'].split('-',1)
    assert alg=='sha512'
    digest=base64.b64decode(enc,validate=True).hex()
    data=(p/'npm-cache/_cacache/content-v2/sha512'/digest[:2]/digest[2:4]/digest[4:]).read_bytes()
    assert hashlib.sha512(data).hexdigest()==digest
    count+=1
    unique.add(digest)
assert count==95 and len(unique)==92
print('BL03_MANIFEST=PASS')
print('NPM_DEPENDENCIES_VERIFIED='+str(count))
print('UNIQUE_TARBALLS_SHA512='+str(len(unique)))
