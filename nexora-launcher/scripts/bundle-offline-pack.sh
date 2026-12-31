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

# 1. Bundle ALL 4 Android OpenJDK runtimes (Java 8, 17, 21, 25) for this ABI ONLY
for major in (8, 17, 21, 25):
    file_name = f"jre{major}-android-{arch_suffix}.tar.xz"
    url = f"{OPENJDK_BASE}/download_jre{major}/{file_name}"
    dest = os.path.join(out_dir, "runtime", file_name)
    print(f"[offline-pack] Downloading Java {major} ({target_abi}): {url}")
    try:
        sz = download_file(url, dest, timeout=180)
        if not is_valid_xz(dest):
            os.remove(dest)
            raise RuntimeError(f"Invalid XZ header or too small ({sz} bytes)")
        ent = asset_entry(
            dest,
            relative_path=f".downloads/{file_name}",
            art_id=f"jre{major}-{target_abi}",
            extract_to=f"runtime/java{major}/{target_abi}",
            validate_zip=False,
        )
        manifest["components"][f"java{major}"] = {
            "version": f"OpenJDK {major} ({target_abi}, offline-pack)",
            "sourceLabel": "Bundled Offline (APK)",
            "artifacts": [ent],
            "totalBytes": ent["sizeBytes"],
        }
        print(f"  OK Java {major}: {sz / (1024 * 1024):.2f} MB")
    except Exception as exc:
        if major == 21:
            print(f"ERROR: Failed to bundle required Java 21 runtime ({target_abi}): {exc}", file=sys.stderr)
            sys.exit(1)
        print(f"WARNING: Skipping optional Java {major} runtime ({target_abi}): {exc}", file=sys.stderr)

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

manifest["totalBytes"] = sum(c["totalBytes"] for c in manifest["components"].values())
manifest_path = os.path.join(out_dir, "offline_manifest.json")
with open(manifest_path, "w", encoding="utf-8") as f:
    json.dump(manifest, f, indent=2)

print(f"[offline-pack] DONE for {target_abi}: {len(manifest['components'])} components, {manifest['totalBytes'] / (1024 * 1024):.2f} MB total")
PY
