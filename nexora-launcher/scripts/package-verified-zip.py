#!/usr/bin/env python3
"""
Standard, corruption-free ZIP packager for verified Nexora APKs.

Creates a standard ZIP_DEFLATED archive (allowZip64=False for maximum compatibility
with Android/OEM archive extractors) containing the APK plus optional audit/checksum files,
then immediately verifies:
  1. Every entry's CRC32 via zipfile.testzip()
  2. Exact byte-for-byte size of every packed entry
  3. Full extraction round-trip into a temporary directory with SHA-256 comparison
"""
import hashlib
import os
import sys
import tempfile
import zipfile


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    if len(sys.argv) < 3:
        print(
            "Usage: package-verified-zip.py <output.zip> <file1> [file2 ...]",
            file=sys.stderr,
        )
        return 2

    out_zip = sys.argv[1]
    inputs = sys.argv[2:]

    for p in inputs:
        if not os.path.isfile(p) or os.path.getsize(p) == 0:
            print(f"ERROR: Missing or empty input file: {p}", file=sys.stderr)
            return 1

    os.makedirs(os.path.dirname(os.path.abspath(out_zip)), exist_ok=True)
    tmp_zip = f"{out_zip}.tmp"
    if os.path.exists(tmp_zip):
        os.remove(tmp_zip)

    expected: dict[str, tuple[int, str]] = {}
    for p in inputs:
        arcname = os.path.basename(p)
        if arcname in expected:
            print(f"ERROR: Duplicate archive entry name: {arcname}", file=sys.stderr)
            return 1
        expected[arcname] = (os.path.getsize(p), sha256_file(p))

    try:
        with zipfile.ZipFile(
            tmp_zip,
            mode="w",
            compression=zipfile.ZIP_DEFLATED,
            compresslevel=6,
            allowZip64=False,
        ) as zf:
            for p in inputs:
                zf.write(p, arcname=os.path.basename(p))

        # Verify CRC32, entry sizes, non-streaming headers, and full round-trip extraction SHA-256
        with zipfile.ZipFile(tmp_zip, mode="r") as zf:
            bad = zf.testzip()
            if bad is not None:
                raise RuntimeError(f"CRC32 check failed on entry: {bad}")
            infos = {info.filename: info for info in zf.infolist()}
            for fn, info in infos.items():
                if info.flag_bits & 0x08:
                    raise RuntimeError(
                        f"Streaming data descriptor flag set on {fn}; may cause CRC errors in ZArchiver."
                    )
            if set(infos.keys()) != set(expected.keys()):
                raise RuntimeError(
                    f"Archive entries mismatch: got {sorted(infos.keys())}, expected {sorted(expected.keys())}"
                )
            with tempfile.TemporaryDirectory(prefix="nexora_zip_verify_") as td:
                zf.extractall(td)
                for arcname, (exp_size, exp_sha) in expected.items():
                    ext_path = os.path.join(td, arcname)
                    if not os.path.isfile(ext_path):
                        raise RuntimeError(f"Extracted file missing: {arcname}")
                    act_size = os.path.getsize(ext_path)
                    if act_size != exp_size:
                        raise RuntimeError(
                            f"Size mismatch for {arcname}: extracted={act_size} expected={exp_size}"
                        )
                    act_sha = sha256_file(ext_path)
                    if act_sha != exp_sha:
                        raise RuntimeError(
                            f"SHA-256 mismatch after extract for {arcname}: {act_sha} != {exp_sha}"
                        )

        os.replace(tmp_zip, out_zip)
        zip_size = os.path.getsize(out_zip)
        zip_sha = sha256_file(out_zip)
        print(f"OK  {os.path.basename(out_zip)} ({zip_size} B, {len(expected)} entries, CRC32 + extract SHA-256 verified)")
        print(f"    SHA-256: {zip_sha}")
        return 0
    except Exception as exc:
        if os.path.exists(tmp_zip):
            os.remove(tmp_zip)
        print(f"ERROR: Failed to package/verify {out_zip}: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
