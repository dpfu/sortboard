#!/usr/bin/env python3
"""Describe a tested static build before GitHub Pages publishes it (stdlib only)."""
import hashlib
import json
import os
from pathlib import Path
import sys

NAME = 'site-manifest.json'


def manifest(directory, repository, revision):
    root = Path(directory)
    files = []
    for path in sorted(root.rglob('*')):
        if path.is_symlink():
            raise ValueError('Build contains a symlink: ' + str(path))
        if not path.is_file() or path == root / NAME:
            continue
        data = path.read_bytes()
        files.append({'path': path.relative_to(root).as_posix(),
                      'size': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
    if not any(item['path'] == 'index.html' for item in files):
        raise ValueError('Build has no index.html')
    version = hashlib.sha256(json.dumps(files, sort_keys=True,
                                       separators=(',', ':')).encode()).hexdigest()
    return {'schema': 'cora.pages-manifest/1', 'repository': repository,
            'revision': revision, 'version': version, 'files': files}


if __name__ == '__main__':
    root = Path(sys.argv[1] if len(sys.argv) > 1 else 'dist')
    value = manifest(root, os.environ['GITHUB_REPOSITORY'], os.environ['GITHUB_SHA'])
    (root / NAME).write_text(json.dumps(value, indent=2) + '\n')
