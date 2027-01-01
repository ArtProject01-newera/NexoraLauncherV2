#!/usr/bin/env bash
set -euo pipefail

# Bundles strictly ABI-matched offline core assets into app/src/main/assets/offline-pack/
# so the Xora Launcher APK carries Java 8/17/21/25 runtimes, LWJGL, JNA, authlib-injector,
# caciocavallo/caciocavallo17, security patches, and Mojang version manifest metadata offline.
#
# Online downloads remain strictly for user-chosen Minecraft versions (client JAR/assets),
# mods/modpacks/shaders/resourcepacks, and Microsoft OAuth login.
#
# Usage:
#   bash scripts/bundle-offline-pack.sh <armeabi-v7a|arm64-v8a>

TARGET_ABI="${1:-}"
if [[ "$TARGET_ABI" != "armeabi-v7a" && "$TARGET_ABI" != "arm64-v8a" ]]; then
  echo "ERROR: Expected ABI 'armeabi-v7a' or 'arm64-v8a', got '${TARGET_ABI}'." >&2
  exit 1
fi

ARCH_SUFFIX="arm64"
if [[ "$TARGET_ABI" == "armeabi-v7a" ]]; then
  ARCH_SUFFIX="arm"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LAUNCHER_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ASSETS_ROOT="${LAUNCHER_ROOT}/app/src/main/assets"
CORE_LIBS_DIR="${ASSETS_ROOT}/launcher-core/libraries"
OUT_DIR="${ASSETS_ROOT}/offline-pack"

rm -rf "$OUT_DIR"
mkdir -p \
  "${OUT_DIR}/runtime" \
  "${OUT_DIR}/files/versions" \
  "${OUT_DIR}/files/libraries/lwjgl/1.21.4" \
  "${OUT_DIR}/files/libraries/jna/1.21.4" \
  "${OUT_DIR}/files/libraries/authlib-injector" \
  "${OUT_DIR}/files/libraries/caciocavallo" \
  "${OUT_DIR}/files/libraries/caciocavallo17" \
  "${OUT_DIR}/files/libraries/launcher-core"

export TARGET_ABI ARCH_SUFFIX CORE_LIBS_DIR OUT_DIR

python3 - <<'PY'
import hashlib
import json
import os
import shutil
import sys
import urllib.error
import urllib.request
import zipfile
from datetime import datetime, timezone

target_abi = os.environ["TARGET_ABI"]
arch_suffix = os.environ["ARCH_SUFFIX"]
core_libs_dir = os.environ["CORE_LIBS_DIR"]
out_dir = os.environ["OUT_DIR"]

UA = "XoraLauncher-OfflinePackBuilder/1.0"
OPENJDK_BASE = "https://github.com/AngelAuraMC/angelauramc-openjdk-build/releases/download"
MOJANG_MANIFEST_URL = "https://launchermeta.mojang.com/mc/game/version_manifest_v2.json"
POJAV_BASE = "https://raw.githubusercontent.com/PojavLauncherTeam/PojavLauncher/v3_openjdk/app_pojavlauncher/src/main/assets/components"
AUTHLIB_LATEST_URL = "https://authlib-injector.yushi.moe/artifact/latest.json"

def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def fetch_bytes(url: str, timeout: int = 30) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()

def download_file(url: str, dest: str, timeout: int = 120) -> int:
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, open(tmp, "wb") as out:
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
        os.replace(tmp, dest)
        return os.path.getsize(dest)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise

def is_valid_xz(path: str) -> bool:
    if not os.path.isfile(path) or os.path.getsize(path) < 1024 * 1024:
        return False
    with open(path, "rb") as f:
        return f.read(6) == b"\xfd7zXZ\x00"

def is_valid_zip(path: str) -> bool:
    if not os.path.isfile(path) or os.path.getsize(path) <= 0:
        return False
    try:
        with zipfile.ZipFile(path, "r") as zf:
            return len(zf.namelist()) > 0
    except Exception:
        return False

def asset_entry(local_path: str, relative_path: str, art_id: str, extract_to=None, validate_zip=False):
    size = os.path.getsize(local_path)
    rel_from_assets = os.path.relpath(local_path, os.path.dirname(out_dir)).replace(os.sep, "/")
    return {
        "id": art_id,
        "fileName": os.path.basename(local_path),
        "assetPath": rel_from_assets,
        "relativePath": relative_path,
        "sizeBytes": size,
        "sha256": sha256_file(local_path),
        "extractTarXzTo": extract_to,
        "validateZip": validate_zip,
    }

manifest = {
    "schemaVersion": 1,
    "abi": target_abi,
    "generatedAt": datetime.now(timezone.utc).isoformat(),
    "components": {},
    "metadataFiles": [],
    "totalBytes": 0,
}

import struct
import tarfile

OPENJDK_API_URL = "https://api.github.com/repos/AngelAuraMC/angelauramc-openjdk-build/releases?per_page=30"
REQUIRED_JAVA_MAJORS = {8, 21}
MIN_RUNTIME_ARCHIVE_BYTES = 5 * 1024 * 1024

EXPECTED_ELF = {
    "arm64-v8a": (2, 183, {"aarch64", "arm64", "arm64-v8a"}),
    "armeabi-v7a": (1, 40, {"arm", "armv7l", "armv7", "aarch32", "armeabi-v7a", "arm32"}),
}

def version_matches_major(ver: str, expected_major: int) -> bool:
    clean = ver.strip()
    if not clean:
        return False
    if expected_major == 8:
        return clean.startswith("1.8") or clean.startswith("8.") or clean == "8"
    return (
        clean == str(expected_major)
        or clean.startswith(f"{expected_major}.")
        or clean.startswith(f"{expected_major}-")
        or clean.startswith(f"{expected_major}+")
    )

def verify_runtime_tar_xz(path: str, major: int, abi: str) -> dict:
    size = os.path.getsize(path)
    if size < MIN_RUNTIME_ARCHIVE_BYTES:
        raise RuntimeError(f"Archive too small ({size} bytes < {MIN_RUNTIME_ARCHIVE_BYTES})")
    if not is_valid_xz(path):
        raise RuntimeError(f"Invalid XZ magic header ({size} bytes)")
    exp_cls, exp_mach, exp_arches = EXPECTED_ELF[abi]
    found_libjvm = None
    found_elf = None
    release_version = None
    release_os_arch = None
    try:
        with tarfile.open(path, "r:xz") as tf:
            for member in tf.getmembers():
                norm = member.name.replace("\\", "/").lstrip("./")
                if not member.isfile():
                    continue
                if os.path.basename(norm) == "libjvm.so" and found_libjvm is None:
                    fobj = tf.extractfile(member)
                    if fobj is None:
                        continue
                    hdr = fobj.read(20)
                    if len(hdr) < 20 or hdr[:4] != b"\x7fELF":
                        raise RuntimeError(f"{norm} is not a valid ELF binary")
                    elf_cls = hdr[4]
                    is_le = hdr[5] == 1
                    e_mach = struct.unpack("<H" if is_le else ">H", hdr[18:20])[0]
                    if elf_cls != exp_cls or e_mach != exp_mach:
                        raise RuntimeError(
                            f"ELF ABI mismatch in {norm}: got ELF{64 if elf_cls == 2 else 32} e_machine={e_mach}, "
                            f"expected {abi} (ELF{64 if exp_cls == 2 else 32} e_machine={exp_mach})"
                        )
                    found_libjvm = norm
                    found_elf = (elf_cls, e_mach)
                elif os.path.basename(norm) == "release" and release_version is None:
                    fobj = tf.extractfile(member)
                    if fobj is None:
                        continue
                    text = fobj.read().decode("utf-8", errors="ignore")
                    for line in text.splitlines():
                        if line.startswith("JAVA_VERSION="):
                            release_version = line.split("=", 1)[1].strip().strip('"')
                        elif line.startswith("OS_ARCH="):
                            release_os_arch = line.split("=", 1)[1].strip().strip('"')
    except tarfile.TarError as exc:
        raise RuntimeError(f"Corrupt TAR.XZ archive: {exc}") from exc

    if not found_libjvm or found_elf is None:
        raise RuntimeError(f"Missing valid libjvm.so inside archive for Java {major} ({abi})")
    if release_version and not version_matches_major(release_version, major):
        raise RuntimeError(f"JAVA_VERSION mismatch: expected Java {major}, got '{release_version}'")
    if release_os_arch and release_os_arch.lower() not in exp_arches:
        raise RuntimeError(f"OS_ARCH mismatch: expected {abi}, got '{release_os_arch}'")
    return {
        "libjvmEntry": found_libjvm,
        "elfClass": 64 if found_elf[0] == 2 else 32,
        "elfMachine": found_elf[1],
        "releaseVersion": release_version,
        "releaseOsArch": release_os_arch,
    }

def fetch_openjdk_api_index() -> dict:
    index = {}
    try:
        req = urllib.request.Request(
            OPENJDK_API_URL,
            headers={"User-Agent": UA, "Accept": "application/vnd.github+json"},
        )
        with urllib.request.urlopen(req, timeout=25) as resp:
            releases = json.loads(resp.read().decode("utf-8"))
        for rel in releases:
            tag = rel.get("tag_name", "")
            for asset in rel.get("assets", []):
                name = asset.get("name", "")
                dl_url = asset.get("browser_download_url", "")
                if not name or not dl_url:
                    continue
                digest_raw = asset.get("digest") or ""
                sha = digest_raw.split("sha256:", 1)[1].lower() if digest_raw.startswith("sha256:") else None
                entry = {
                    "tag": tag,
                    "url": dl_url,
                    "size": int(asset.get("size") or 0),
                    "sha256": sha,
                    "published": (rel.get("published_at") or "")[:10],
                }
                existing = index.setdefault(name, [])
                existing.append(entry)
    except Exception as exc:
        print(f"WARNING: Could not query AngelAuraMC releases API ({exc}); falling back to direct release URLs.", file=sys.stderr)
    return index

def download_file_verified(url: str, dest: str, expected_size: int = 0, expected_sha256=None, timeout: int = 180) -> int:
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    last_err = None
    for attempt in range(1, 4):
        if os.path.exists(tmp):
            os.remove(tmp)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status = getattr(resp, "status", 200)
                if status != 200:
                    raise RuntimeError(f"Unexpected HTTP {status} for {url}")
                content_len_hdr = resp.headers.get("Content-Length")
                hdr_size = int(content_len_hdr) if content_len_hdr and content_len_hdr.isdigit() else 0
                with open(tmp, "wb") as out:
                    while True:
                        chunk = resp.read(1024 * 1024)
                        if not chunk:
                            break
                        out.write(chunk)
            actual_size = os.path.getsize(tmp)
            if actual_size <= 0:
                raise RuntimeError("Downloaded file is empty")
            if hdr_size > 0 and actual_size != hdr_size:
                raise RuntimeError(f"Truncated download vs Content-Length ({actual_size} != {hdr_size})")
            if expected_size > 0 and actual_size != expected_size:
                raise RuntimeError(f"Size mismatch vs expected ({actual_size} != {expected_size})")
            if expected_sha256:
                actual_sha = sha256_file(tmp)
                if actual_sha.lower() != expected_sha256.lower():
                    raise RuntimeError(f"SHA-256 mismatch (expected {expected_sha256}, got {actual_sha})")
            os.replace(tmp, dest)
            return actual_size
        except Exception as exc:
            last_err = exc
            if os.path.exists(tmp):
                os.remove(tmp)
            print(f"  Attempt {attempt}/3 failed for {url}: {exc}", file=sys.stderr)
    raise RuntimeError(f"All 3 attempts failed for {url}: {last_err}")

# 1. Bundle ALL 4 Android OpenJDK runtimes (Java 8, 17, 21, 25) for this ABI ONLY
# Java 8 and Java 21 are strictly REQUIRED — never silently skip invalid/missing Java 8!
api_index = fetch_openjdk_api_index()
for major in (8, 17, 21, 25):
    file_name = f"jre{major}-android-{arch_suffix}.tar.xz"
    dest = os.path.join(out_dir, "runtime", file_name)
    if any(bad in file_name.lower() for bad in ("x86", "amd64", "linux", "windows", "macos")):
        print(f"ERROR: Refusing non-Android ARM runtime filename: {file_name}", file=sys.stderr)
        sys.exit(1)

    preferred_tag = f"download_jre{major}"
    candidates = []
    api_entries = sorted(
        api_index.get(file_name, []),
        key=lambda e: (0 if e["tag"] == preferred_tag else 1, 0 if e["tag"] == "download" else 1),
    )
    for e in api_entries:
        candidates.append((e["url"], e["size"], e["sha256"], f"api:{e['tag']}"))
    for fallback_tag in (preferred_tag, "download"):
        fb_url = f"{OPENJDK_BASE}/{fallback_tag}/{file_name}"
        if all(c[0] != fb_url for c in candidates):
            candidates.append((fb_url, 0, None, f"direct:{fallback_tag}"))

    bundled_ok = False
    errors = []
    for url, exp_size, exp_sha, label in candidates:
        print(f"[offline-pack] Downloading Java {major} ({target_abi}) [{label}]: {url}")
        try:
            sz = download_file_verified(url, dest, expected_size=exp_size, expected_sha256=exp_sha, timeout=180)
            info = verify_runtime_tar_xz(dest, major, target_abi)
            ent = asset_entry(
                dest,
                relative_path=f".downloads/{file_name}",
                art_id=f"jre{major}-{target_abi}",
                extract_to=f"runtime/java{major}/{target_abi}",
                validate_zip=False,
            )
            ent["abi"] = target_abi
            ent["elfClass"] = info["elfClass"]
            ent["elfMachine"] = info["elfMachine"]
            ent["libjvmEntry"] = info["libjvmEntry"]
            if info["releaseVersion"]:
                ent["releaseVersion"] = info["releaseVersion"]
            if info["releaseOsArch"]:
                ent["releaseOsArch"] = info["releaseOsArch"]
            manifest["components"][f"java{major}"] = {
                "version": f"OpenJDK {major} ({target_abi}, offline-pack)",
                "abi": target_abi,
                "sourceLabel": "Bundled Offline (APK)",
                "sourceUrl": url,
                "verified": True,
                "artifacts": [ent],
                "totalBytes": ent["sizeBytes"],
            }
            print(
                f"  OK Java {major} ({target_abi}): {sz / (1024 * 1024):.2f} MB | "
                f"ELF{info['elfClass']} machine={info['elfMachine']} | "
                f"libjvm={info['libjvmEntry']} | sha256={ent['sha256'][:16]}…"
            )
            bundled_ok = True
            break
        except Exception as exc:
            if os.path.exists(dest):
                os.remove(dest)
            errors.append(f"[{label}] {exc}")
            print(f"  Candidate failed for Java {major} ({target_abi}) [{label}]: {exc}", file=sys.stderr)

    if not bundled_ok:
        detail = " | ".join(errors) if errors else "No valid Android OpenJDK candidates found"
        if major in REQUIRED_JAVA_MAJORS:
            print(f"ERROR: Failed to bundle REQUIRED Java {major} runtime ({target_abi}): {detail}", file=sys.stderr)
            sys.exit(1)
        print(f"WARNING: Skipping optional Java {major} runtime ({target_abi}): {detail}", file=sys.stderr)


# 2. Bundle Mojang version manifest metadata (NO game JARs — initial versions stay empty!)
mc_meta = None
try:
    print(f"[offline-pack] Downloading Mojang version_manifest_v2.json")
    raw_manifest = fetch_bytes(MOJANG_MANIFEST_URL, timeout=30)
    manifest_dest = os.path.join(out_dir, "files", "version_manifest_cache.json")
    with open(manifest_dest, "wb") as f:
        f.write(raw_manifest)
    manifest["metadataFiles"].append(os.path.relpath(manifest_dest, os.path.dirname(out_dir)).replace(os.sep, "/"))
    parsed = json.loads(raw_manifest.decode("utf-8"))
    for target_ver in ("1.21.4", "1.16.5"):
        match = next((v for v in parsed.get("versions", []) if v.get("id") == target_ver), None)
        if not match or not match.get("url"):
            continue
        ver_raw = fetch_bytes(match["url"], timeout=30)
        ver_dest = os.path.join(out_dir, "files", "versions", f"{target_ver}.json")
        with open(ver_dest, "wb") as f:
            f.write(ver_raw)
        manifest["metadataFiles"].append(os.path.relpath(ver_dest, os.path.dirname(out_dir)).replace(os.sep, "/"))
        if target_ver == "1.21.4":
            mc_meta = json.loads(ver_raw.decode("utf-8"))
    print("  OK Mojang manifest metadata bundled (game JARs NOT bundled)")
except Exception as exc:
    print(f"WARNING: Failed to fetch Mojang manifest metadata: {exc}", file=sys.stderr)

# 3. Bundle Mojang official LWJGL 3.3.3 + lwjgl-glfw-classes.jar & JNA 5.15.0 (from 1.21.4 metadata)
if mc_meta:
    lwjgl_arts = []
    jna_arts = []
    lwjgl_ver = "3.3.3"
    jna_ver = "5.15.0"
    seen = set()
    for lib in mc_meta.get("libraries", []):
        name = lib.get("name", "")
        if ":natives-" in name:
            continue
        artifact = (lib.get("downloads") or {}).get("artifact") or {}
        art_path = artifact.get("path", "")
        art_url = artifact.get("url", "")
        if not art_path or not art_url or art_path in seen:
            continue
        seen.add(art_path)
        parts = name.split(":")
        ver = parts[2] if len(parts) >= 3 else "unknown"
        if name.startswith("org.lwjgl:") or name.startswith("org.lwjgl.lwjgl:"):
            if lwjgl_ver == "3.3.3" and ver != "unknown":
                lwjgl_ver = ver
            rel_path = f"libraries/lwjgl/1.21.4/{art_path}"
            dest = os.path.join(out_dir, "files", rel_path)
            try:
                download_file(art_url, dest, timeout=60)
                if not is_valid_zip(dest):
                    os.remove(dest)
                    raise RuntimeError("Invalid ZIP/JAR")
                lwjgl_arts.append(asset_entry(dest, rel_path, name, validate_zip=True))
            except Exception as exc:
                print(f"WARNING: Failed to bundle LWJGL artifact {name}: {exc}", file=sys.stderr)
        elif name.startswith("net.java.dev.jna:"):
            if jna_ver == "5.15.0" and ver != "unknown":
                jna_ver = ver
            rel_path = f"libraries/jna/1.21.4/{art_path}"
            dest = os.path.join(out_dir, "files", rel_path)
            try:
                download_file(art_url, dest, timeout=60)
                if not is_valid_zip(dest):
                    os.remove(dest)
                    raise RuntimeError("Invalid ZIP/JAR")
                jna_arts.append(asset_entry(dest, rel_path, name, validate_zip=True))
            except Exception as exc:
                print(f"WARNING: Failed to bundle JNA artifact {name}: {exc}", file=sys.stderr)

    # PojavLauncher lwjgl-glfw-classes.jar
    glfw_rel = "libraries/lwjgl/1.21.4/lwjgl-glfw-classes.jar"
    glfw_dest = os.path.join(out_dir, "files", glfw_rel)
    try:
        download_file(f"{POJAV_BASE}/lwjgl3/lwjgl-glfw-classes.jar", glfw_dest, timeout=60)
        if is_valid_zip(glfw_dest):
            lwjgl_arts.append(asset_entry(glfw_dest, glfw_rel, "org.lwjgl:lwjgl-glfw-classes:android", validate_zip=True))
        else:
            os.remove(glfw_dest)
    except Exception as exc:
        print(f"WARNING: Failed to bundle lwjgl-glfw-classes.jar: {exc}", file=sys.stderr)

    if lwjgl_arts:
        manifest["components"]["lwjgl"] = {
            "version": f"{lwjgl_ver} (offline-pack)",
            "sourceLabel": "Bundled Offline (APK)",
            "artifacts": lwjgl_arts,
            "totalBytes": sum(a["sizeBytes"] for a in lwjgl_arts),
        }
        print(f"  OK LWJGL: {len(lwjgl_arts)} jars ({manifest['components']['lwjgl']['totalBytes'] / (1024 * 1024):.2f} MB)")
    if jna_arts:
        manifest["components"]["jna"] = {
            "version": f"{jna_ver} (offline-pack)",
            "sourceLabel": "Bundled Offline (APK)",
            "artifacts": jna_arts,
            "totalBytes": sum(a["sizeBytes"] for a in jna_arts),
        }
        print(f"  OK JNA: {len(jna_arts)} jars ({manifest['components']['jna']['totalBytes'] / (1024 * 1024):.2f} MB)")

# 4. Bundle authlib-injector (prefer latest from yushi.moe, fallback to repo copy)
authlib_done = False
try:
    auth_meta = json.loads(fetch_bytes(AUTHLIB_LATEST_URL, timeout=20).decode("utf-8"))
    ver = auth_meta["version"]
    dl_url = auth_meta["download_url"]
    rel_path = f"libraries/authlib-injector/authlib-injector-{ver}.jar"
    dest = os.path.join(out_dir, "files", rel_path)
    download_file(dl_url, dest, timeout=60)
    if is_valid_zip(dest):
        ent = asset_entry(dest, rel_path, "authlib-injector", validate_zip=True)
        manifest["components"]["authlib-injector"] = {
            "version": f"v{ver} (offline-pack)",
            "sourceLabel": "Bundled Offline (APK)",
            "artifacts": [ent],
            "totalBytes": ent["sizeBytes"],
        }
        authlib_done = True
        print(f"  OK authlib-injector v{ver}")
except Exception as exc:
    print(f"WARNING: Could not fetch latest authlib-injector ({exc}), using repo copy.", file=sys.stderr)

if not authlib_done:
    local_auth_dir = os.path.join(core_libs_dir, "authlib-injector")
    if os.path.isdir(local_auth_dir):
        for fn in sorted(os.listdir(local_auth_dir)):
            if fn.endswith(".jar"):
                src = os.path.join(local_auth_dir, fn)
                rel_path = f"libraries/authlib-injector/{fn}"
                dest = os.path.join(out_dir, "files", rel_path)
                shutil.copy2(src, dest)
                ent = asset_entry(dest, rel_path, "authlib-injector", validate_zip=True)
                manifest["components"]["authlib-injector"] = {
                    "version": f"{fn} (offline-pack)",
                    "sourceLabel": "Bundled Offline (APK)",
                    "artifacts": [ent],
                    "totalBytes": ent["sizeBytes"],
                }
                print(f"  OK authlib-injector (repo fallback): {fn}")
                break

# 5. Copy caciocavallo, caciocavallo17, and launcher-core security pack directly from repo assets
def copy_local_component(comp_id: str, subdir: str, version_label: str, files: list):
    arts = []
    for fn, is_jar in files:
        src = os.path.join(core_libs_dir, subdir, fn)
        if not os.path.isfile(src):
            continue
        rel_path = f"libraries/{subdir}/{fn}"
        dest = os.path.join(out_dir, "files", rel_path)
        shutil.copy2(src, dest)
        arts.append(asset_entry(dest, rel_path, f"{comp_id}:{fn}", validate_zip=is_jar))
    if arts:
        manifest["components"][comp_id] = {
            "version": version_label,
            "sourceLabel": "Bundled Offline (APK)",
            "artifacts": arts,
            "totalBytes": sum(a["sizeBytes"] for a in arts),
        }
        print(f"  OK {comp_id}: {len(arts)} files")

copy_local_component(
    "caciocavallo",
    "caciocavallo",
    "1.10-SNAPSHOT (offline-pack)",
    [
        ("ResConfHack.jar", True),
        ("cacio-androidnw-1.10-SNAPSHOT.jar", True),
        ("cacio-shared-1.10-SNAPSHOT.jar", True),
    ],
)
copy_local_component(
    "caciocavallo17",
    "caciocavallo17",
    "1.18-SNAPSHOT (offline-pack)",
    [
        ("cacio-shared-1.18-SNAPSHOT.jar", True),
        ("cacio-tta-1.18-SNAPSHOT.jar", True),
    ],
)
copy_local_component(
    "launcher-core",
    "launcher-core",
    "v3_openjdk security pack (offline-pack)",
    [
        ("java_sandbox.policy", False),
        ("log4j-rce-patch-1.7.xml", False),
        ("log4j-rce-patch-1.12.xml", False),
        ("log4j-rce-patch-1.21.2.xml", False),
        ("pro-grade.jar", True),
    ],
)

# Remove any stray .part files before finalizing manifest
for root, _, files in os.walk(out_dir):
    for fn in files:
        if fn.endswith(".part"):
            os.remove(os.path.join(root, fn))

# Strict pre-manifest verification: fail loudly instead of writing an incomplete/mismatched manifest
assets_root = os.path.dirname(out_dir)
expected_j8_name = f"jre8-android-{arch_suffix}.tar.xz"
forbidden_j8_suffix = "android-arm.tar.xz" if target_abi == "arm64-v8a" else "android-arm64.tar.xz"

for req_comp in ("java8", "java21"):
    if req_comp not in manifest["components"]:
        print(f"ERROR: Required component '{req_comp}' missing from offline-pack manifest for {target_abi}!", file=sys.stderr)
        sys.exit(1)

j8_comp = manifest["components"]["java8"]
if j8_comp.get("abi") != target_abi or not j8_comp.get("artifacts"):
    print(f"ERROR: Java 8 manifest entry ABI mismatch for {target_abi}: {j8_comp.get('abi')}", file=sys.stderr)
    sys.exit(1)
j8_art = j8_comp["artifacts"][0]
if j8_art.get("fileName") != expected_j8_name or forbidden_j8_suffix in j8_art.get("fileName", ""):
    print(
        f"ERROR: Cross-ABI contamination for Java 8: expected {expected_j8_name}, got {j8_art.get('fileName')}",
        file=sys.stderr,
    )
    sys.exit(1)

for comp_id, comp in manifest["components"].items():
    for art in comp.get("artifacts", []):
        ap = os.path.join(assets_root, art["assetPath"])
        if not os.path.isfile(ap):
            print(f"ERROR: Manifest asset missing on disk ({comp_id}): {art['assetPath']}", file=sys.stderr)
            sys.exit(1)
        actual_sz = os.path.getsize(ap)
        if actual_sz != art["sizeBytes"] or actual_sz <= 0:
            print(f"ERROR: Manifest asset size mismatch ({comp_id}): {art['assetPath']} ({actual_sz} != {art['sizeBytes']})", file=sys.stderr)
            sys.exit(1)
        if not art.get("sha256"):
            print(f"ERROR: Manifest asset missing SHA-256 ({comp_id}): {art['assetPath']}", file=sys.stderr)
            sys.exit(1)
        if comp_id.startswith("java") and forbidden_j8_suffix.replace("android-", "") in art["fileName"]:
            print(f"ERROR: Cross-ABI runtime contamination ({comp_id}): {art['fileName']} in {target_abi} pack", file=sys.stderr)
            sys.exit(1)

manifest["totalBytes"] = sum(c["totalBytes"] for c in manifest["components"].values())
manifest_path = os.path.join(out_dir, "offline_manifest.json")
with open(manifest_path, "w", encoding="utf-8") as f:
    json.dump(manifest, f, indent=2)

print(f"[offline-pack] DONE for {target_abi}: {len(manifest['components'])} components, {manifest['totalBytes'] / (1024 * 1024):.2f} MB total")
PY
