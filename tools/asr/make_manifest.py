#!/usr/bin/env python3
"""Hash a locally supplied model directory into a tarazu.langpack/1 manifest.json. Does not download or modify anything.

  make_manifest.py DIR --id whisper-base-int8-test --lang en --family faster-whisper --quantization int8 --runtime ctranslate2 \
                       --license-name "<name you verified>" [--license-reviewed] [--restriction "non-commercial"] [--source-revision <git sha>]

`license.reviewed` is false unless you pass --license-reviewed, and the pack manager refuses to install an unreviewed pack.
`approvedForProduction` is always false: approval is a separate human decision, not a flag this tool can set.
"""
import argparse, hashlib, json, os, sys

ap = argparse.ArgumentParser()
ap.add_argument("dir"); ap.add_argument("--id", required=True); ap.add_argument("--pack-version", default="1"); ap.add_argument("--lang", required=True, choices=["hi", "bn", "en", "hinglish"])
ap.add_argument("--family", required=True); ap.add_argument("--quantization", required=True); ap.add_argument("--runtime", required=True); ap.add_argument("--source-revision")
ap.add_argument("--license-name", required=True); ap.add_argument("--license-reviewed", action="store_true"); ap.add_argument("--restriction", action="append", default=[])
a = ap.parse_args()
files = []
for root, _d, names in os.walk(a.dir):
    for n in sorted(names):
        if n == "manifest.json":
            continue
        p = os.path.join(root, n); h = hashlib.sha256()
        with open(p, "rb") as f:
            for c in iter(lambda: f.read(1 << 20), b""):
                h.update(c)
        files.append({"path": os.path.relpath(p, a.dir).replace(os.sep, "/"), "bytes": os.path.getsize(p), "sha256": h.hexdigest()})
model = {"family": a.family, "quantization": a.quantization, "runtime": a.runtime}
if a.source_revision:
    model["sourceRevision"] = a.source_revision
m = {"version": "tarazu.langpack/1", "id": a.id, "packVersion": a.pack_version, "lang": a.lang, "model": model, "files": sorted(files, key=lambda f: f["path"]),
     "license": {"name": a.license_name, "reviewed": a.license_reviewed, "restrictions": a.restriction}, "approvedForProduction": False}
json.dump(m, open(os.path.join(a.dir, "manifest.json"), "w", encoding="utf8"), indent=1)
print(f"{len(files)} files, {sum(f['bytes'] for f in files)} bytes; license.reviewed={a.license_reviewed}", file=sys.stderr)
