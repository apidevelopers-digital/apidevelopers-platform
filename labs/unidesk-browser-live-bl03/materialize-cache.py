#!/usr/bin/env python3
"""Reconstitute the exact audited npm cache. No dependency scripts are executed."""
import argparse, base64, hashlib, json, shutil, urllib.parse, urllib.request
from pathlib import Path

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise RuntimeError("REDIRECT_REJECTED")

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("context",type=Path)
    parser.add_argument("--cache-from",type=Path,help="Optional verified local content-v2/sha512 directory")
    args=parser.parse_args()
    p=args.context.resolve()
    assert not any(f.is_symlink() for f in p.rglob("*"))
    manifest={}
    for line in (p/"SHA256SUMS").read_text().splitlines():
        digest,name=line.split("  ",1)
        assert name not in manifest and not Path(name).is_absolute() and ".." not in Path(name).parts
        manifest[name]=digest
        if not name.startswith("npm-cache/"):
            assert hashlib.sha256((p/name).read_bytes()).hexdigest()==digest,name
    lock=(p/"app/package-lock.json").read_bytes()
    assert hashlib.sha256(lock).hexdigest()=="bba4b4b9b57763de63f47ca11b1ceed003e282713942280db16908bf61bab543"
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    count=0; unique=set()
    for name,v in json.loads(lock)["packages"].items():
        if not name: continue
        url=urllib.parse.urlsplit(v["resolved"])
        assert url.scheme=="https" and url.netloc=="registry.npmjs.org" and not url.query and not url.fragment
        assert not v.get("link")
        alg,encoded=v["integrity"].split("-",1)
        assert alg=="sha512"
        digest=base64.b64decode(encoded,validate=True).hex()
        assert len(digest)==128
        count+=1
        if digest in unique: continue
        unique.add(digest)
        suffix=Path(digest[:2])/digest[2:4]/digest[4:]
        rel=(Path("npm-cache/_cacache/content-v2/sha512")/suffix).as_posix()
        assert rel in manifest
        target=p/rel
        if target.exists():
            data=target.read_bytes()
        elif args.cache_from:
            data=(args.cache_from/suffix).read_bytes()
        else:
            with opener.open(v["resolved"],timeout=45) as resp:
                assert resp.status==200 and resp.geturl()==v["resolved"]
                data=resp.read(32*1024*1024+1)
                assert len(data)<=32*1024*1024
        assert hashlib.sha512(data).hexdigest()==digest
        assert hashlib.sha256(data).hexdigest()==manifest[rel]
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(data)
    assert count==95 and len(unique)==92
    print("CACHE_RECONSTRUCTED=PASS")
    print("NPM_ENTRIES=95")
    print("NPM_TARBALLS=92")

if __name__=="__main__":
    main()
