"""Write the same catalog archive regardless of file metadata or system tar."""
import gzip
from pathlib import Path
import sys
import tarfile

source, target = map(Path, sys.argv[1:3])
target.parent.mkdir(parents=True, exist_ok=True)
with target.open("xb") as file:
    with gzip.GzipFile(filename="", fileobj=file, mode="wb", mtime=0, compresslevel=6) as stream:
        with tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            for name in sorted(sys.argv[3:]):
                entry = tarfile.TarInfo(name)
                path = source / name
                entry.size = path.stat().st_size
                with path.open("rb") as data:
                    archive.addfile(entry, data)
