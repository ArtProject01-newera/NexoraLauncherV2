#!/usr/bin/env bash
set -euo pipefail

# Compares a previous WORKING ARMv7 APK against a new FAILING ARMv7 APK
# to identify the exact regression causing Android "Aplikasi tidak terinstal."
#
# Usage:
#   bash scripts/compare-apks.sh <old_working.apk> <new_failing.apk>

OLD_APK="${1:-}"
NEW_APK="${2:-}"

if [[ -z "$OLD_APK" || -z "$NEW_APK" ]]; then
    echo "Usage: bash scripts/compare-apks.sh <old_working.apk> <new_failing.apk>" >&2
    exit 1
fi
if [[ ! -f "$OLD_APK" || ! -f "$NEW_APK" ]]; then
    echo "ERROR: Both APK files must exist." >&2
    exit 1
fi

SDK_DIR="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
APKSIGNER_BIN="$(command -v apksigner || true)"
AAPT2_BIN="$(command -v aapt2 || true)"
ZIPALIGN_BIN="$(command -v zipalign || true)"
APKANALYZER_BIN="$(command -v apkanalyzer || true)"
READELF_BIN="$(command -v readelf || true)"
if [[ -n "$SDK_DIR" && -d "$SDK_DIR/build-tools" ]]; then
    LATEST_BT="$(find "$SDK_DIR/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1 || true)"
    if [[ -n "$LATEST_BT" ]]; then
        [[ -z "$APKSIGNER_BIN" && -x "$LATEST_BT/apksigner" ]] && APKSIGNER_BIN="$LATEST_BT/apksigner"
        [[ -z "$AAPT2_BIN" && -x "$LATEST_BT/aapt2" ]] && AAPT2_BIN="$LATEST_BT/aapt2"
        [[ -z "$ZIPALIGN_BIN" && -x "$LATEST_BT/zipalign" ]] && ZIPALIGN_BIN="$LATEST_BT/zipalign"
    fi
fi

python3 - "$OLD_APK" "$NEW_APK" "$APKSIGNER_BIN" "$AAPT2_BIN" "$ZIPALIGN_BIN" "$APKANALYZER_BIN" "$READELF_BIN" <<'PY'
import hashlib, re, subprocess, sys, tempfile, zipfile, os

old_apk, new_apk, apksigner_bin, aapt2_bin, zipalign_bin, apkanalyzer_bin, readelf_bin = sys.argv[1:]

def inspect(path):
    info = {
        "file": os.path.basename(path),
        "size": os.path.getsize(path),
        "sha256": "",
        "package": "?",
        "versionCode": "?",
        "versionName": "?",
        "minSdk": "?",
        "targetSdk": "?",
        "nativeCode": "?",
        "certSha256": "?",
        "certDn": "?",
        "sigValid": "?",
        "zipalign": "?",
        "zipCrc": "?",
        "dexCount": 0,
        "libs": {},
        "needed": {},
        "analyzerSummary": "?",
    }
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for ch in iter(lambda: f.read(1024 * 1024), b""):
            h.update(ch)
    info["sha256"] = h.hexdigest()

    try:
        with zipfile.ZipFile(path, "r") as zf:
            bad = zf.testzip()
            info["zipCrc"] = "PASS" if bad is None else f"CORRUPT ({bad})"
            with tempfile.TemporaryDirectory() as td:
                for ent in zf.infolist():
                    if ent.filename.startswith("classes") and ent.filename.endswith(".dex"):
                        info["dexCount"] += 1
                    elif ent.filename.startswith("lib/") and ent.filename.endswith(".so"):
                        info["libs"][ent.filename] = ent.file_size
                        if readelf_bin:
                            p = os.path.join(td, os.path.basename(ent.filename))
                            with open(p, "wb") as out:
                                out.write(zf.read(ent.filename))
                            r = subprocess.run([readelf_bin, "-d", p], capture_output=True, text=True)
                            info["needed"][ent.filename] = re.findall(r"Shared library: \[([^\]]+)\]", r.stdout or "")
    except Exception as exc:
        info["zipCrc"] = f"BAD ZIP ({exc})"

    if aapt2_bin:
        r = subprocess.run([aapt2_bin, "dump", "badging", path], capture_output=True, text=True)
        out = r.stdout or ""
        for pat, key in [
            (r"package: name='([^']+)'", "package"),
            (r"versionCode='([^']+)'", "versionCode"),
            (r"versionName='([^']+)'", "versionName"),
            (r"sdkVersion:'([^']+)'", "minSdk"),
            (r"targetSdkVersion:'([^']+)'", "targetSdk"),
            (r"native-code:\s*(.+)", "nativeCode"),
        ]:
            m = re.search(pat, out)
            if m:
                info[key] = m.group(1).strip()

    if apksigner_bin:
        r = subprocess.run([apksigner_bin, "verify", "--verbose", "--print-certs", path], capture_output=True, text=True)
        info["sigValid"] = "PASS" if r.returncode == 0 else "FAIL"
        out = r.stdout or ""
        m = re.search(r"Signer #1 certificate SHA-256 digest:\s*([0-9a-fA-F:]+)", out)
        if m:
            info["certSha256"] = m.group(1).strip().lower()
        m2 = re.search(r"Signer #1 certificate DN:\s*(.+)", out)
        if m2:
            info["certDn"] = m2.group(1).strip()

    if zipalign_bin:
        r = subprocess.run([zipalign_bin, "-c", "-v", "4", path], capture_output=True, text=True)
        info["zipalign"] = "PASS" if r.returncode == 0 else "FAIL"

    if apkanalyzer_bin:
        r = subprocess.run([apkanalyzer_bin, "apk", "summary", path], capture_output=True, text=True)
        if r.returncode == 0:
            info["analyzerSummary"] = r.stdout.strip()

    return info

o = inspect(old_apk)
n = inspect(new_apk)

print("=== NEXORA APK COMPARISON REPORT ===")
for key in ("file", "size", "sha256", "package", "versionCode", "versionName", "minSdk", "targetSdk", "nativeCode", "dexCount", "zipCrc", "zipalign", "sigValid", "certSha256", "certDn", "analyzerSummary"):
    mark = "  " if o[key] == n[key] else "!!"
    print(f"{mark} {key:15s} | OLD: {o[key]} | NEW: {n[key]}")

print("\n=== NATIVE LIBRARY DIFF ===")
old_libs, new_libs = set(o["libs"]), set(n["libs"])
print("Added libs  :", sorted(new_libs - old_libs) or "none")
print("Removed libs:", sorted(old_libs - new_libs) or "none")

print("\n=== INSTALLATION REGRESSION DIAGNOSIS ===")
findings = []
if o["package"] != "?" and n["package"] != "?" and o["package"] != n["package"]:
    findings.append(f"Package ID changed: {o['package']} -> {n['package']} (cannot update in-place).")
if o["certSha256"] != "?" and n["certSha256"] != "?" and o["certSha256"] != n["certSha256"]:
    findings.append("SIGNING CERTIFICATE CHANGED -> INSTALL_FAILED_UPDATE_INCOMPATIBLE! Restore original keystore via GitHub Secrets.")
if o["versionCode"].isdigit() and n["versionCode"].isdigit() and int(n["versionCode"]) < int(o["versionCode"]):
    findings.append(f"VERSION DOWNGRADE: {o['versionCode']} -> {n['versionCode']} -> INSTALL_FAILED_VERSION_DOWNGRADE!")
if o["nativeCode"] != "?" and n["nativeCode"] != "?" and o["nativeCode"] != n["nativeCode"]:
    findings.append(f"ABI changed: {o['nativeCode']} -> {n['nativeCode']}.")
if n["zipalign"] == "FAIL":
    findings.append("New APK fails zipalign -c -v 4 -> INSTALL_FAILED_INVALID_APK.")
if n["sigValid"] == "FAIL":
    findings.append("New APK fails apksigner verify -> INSTALL_PARSE_FAILED_NO_CERTIFICATES / invalid signature.")
if not findings:
    findings.append("No manifest/cert/version/ABI regression found statically. Run scripts/diagnose-install.sh on device via ADB for exact PackageManager error.")
for f in findings:
    print(" -", f)
PY
