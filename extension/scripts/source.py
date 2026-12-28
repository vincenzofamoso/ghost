"""Package the exact committed extension and its production dependency sources."""

import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile

root = Path.cwd()
revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
if subprocess.check_output(["git", "diff", "HEAD", "--", "."]):
    raise SystemExit("Commit extension changes before packaging release sources")
package = json.loads((root / "package.json").read_text())
lock = json.loads((root / "package-lock.json").read_text())
name = f"ghost-wallet-extension-{package['version']}-source.tar.gz"
output = root / "artifacts" / name
prefix = "ghost-wallet-extension-source"
repository = subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip()
source = subprocess.check_output(["git", "-C", repository, "archive", "HEAD", "extension"])
inventory = []


def add_bytes(archive, name, content, mode=0o644):
    info = tarfile.TarInfo(f"{prefix}/{name}")
    info.size = len(content)
    info.mode = mode
    info.mtime = 0
    archive.addfile(info, io.BytesIO(content))


output.parent.mkdir(exist_ok=True)
with output.open("wb") as target, gzip.GzipFile(fileobj=target, mode="wb", mtime=0) as gz:
    with tarfile.open(fileobj=gz, mode="w") as archive:
        with tarfile.open(fileobj=io.BytesIO(source), mode="r:") as original:
            for item in original:
                if item.isfile():
                    add_bytes(archive, item.name, original.extractfile(item).read(), item.mode)
        for path, metadata in sorted(lock["packages"].items()):
            if not path or metadata.get("dev"):
                continue
            directory = root / path
            if not directory.is_dir() or directory.is_symlink():
                raise SystemExit(f"Missing production package: {path}")
            inventory.append({"path": path, **metadata})
            # Nested packages are included once through their own lockfile entry.
            for current, folders, files in os.walk(directory, followlinks=False):
                folders[:] = sorted(
                    f for f in folders
                    if f not in {"node_modules", ".git", ".cache"}
                    and not (Path(current) / f).is_symlink()
                )
                for filename in sorted(files):
                    file = Path(current) / filename
                    if file.is_symlink():
                        continue
                    add_bytes(archive, "extension/" + str(file.relative_to(root)), file.read_bytes())
        add_bytes(archive, "SOURCE-MANIFEST.json", json.dumps({
            "revision": revision,
            "extensionVersion": package["version"],
            "license": "GPL-3.0-only",
            "lockfileSha256": hashlib.sha256((root / "package-lock.json").read_bytes()).hexdigest(),
            "productionPackages": inventory,
        }, indent=2).encode() + b"\n")

checksum = hashlib.sha256(output.read_bytes()).hexdigest()
sums = root / "artifacts" / "SHA256SUMS"
existing = sums.read_text().splitlines() if sums.exists() else []
existing = [line for line in existing if not line.endswith("  " + name)]
sums.write_text("\n".join([*existing, checksum + "  " + name]) + "\n")
print(f"Packaged release source: {output.name} ({output.stat().st_size} bytes)")
