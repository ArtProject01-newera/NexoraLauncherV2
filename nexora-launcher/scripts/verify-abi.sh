#!/usr/bin/env bash
set -euo pipefail

# Verifies APK ZIP integrity (CRC32), standalone manifest metadata (aapt2 + apkanalyzer),
# strict ABI isolation, ELF headers + readelf DT_NEEDED + file checks for EVERY .so,
# verbose zipalign (-c -v 4), cryptographic signature (apksigner v1/v2/v3) + optional
# certificate SHA-256 fingerprint pinning, SHA-256 checksums, and writes an APK-AUDIT report.
#
# Usage:
#   bash scripts/verify-abi.sh <apk_dir> [sha256_file] [audit_report_file] \
#     [--require-signed] [--require-tools] [--expect-abi <abi>] [--expect-cert-sha256 <hex>]

APK_DIR=""
SUMS_FILE=""
REPORT_FILE=""
REQUIRE_SIGNED=0
REQUIRE_TOOLS=0
EXPECTED_ABI_OVERRIDE=""
EXPECTED_CERT_SHA256=""

POSITIONAL=()
while [[ $# -gt 0 ]]; do
    case "$1" in
        --require-signed)
            REQUIRE_SIGNED=1
            shift
            ;;
        --require-tools)
            REQUIRE_TOOLS=1
            shift
            ;;
        --expect-abi)
            EXPECTED_ABI_OVERRIDE="${2:-}"
            shift 2
            ;;
        --expect-abi=*)
            EXPECTED_ABI_OVERRIDE="${1#*=}"
            shift
            ;;
        --expect-cert-sha256)
            EXPECTED_CERT_SHA256="${2:-}"
            shift 2
            ;;
        --expect-cert-sha256=*)
            EXPECTED_CERT_SHA256="${1#*=}"
            shift
            ;;
        *)
            POSITIONAL+=("$1")
            shift
            ;;
    esac
done

APK_DIR="${POSITIONAL[0]:-app/build/outputs/apk/release}"
SUMS_FILE="${POSITIONAL[1]:-}"
REPORT_FILE="${POSITIONAL[2]:-}"

MIN_APK_BYTES=102400

if [[ ! -d "$APK_DIR" ]]; then
    echo "ERROR: APK output directory not found: $APK_DIR" >&2
    exit 1
fi

if [[ -n "$SUMS_FILE" ]]; then
    : > "$SUMS_FILE"
fi
if [[ -n "$REPORT_FILE" ]]; then
    : > "$REPORT_FILE"
fi

# Locate Android build-tools (apksigner, aapt2, aapt, zipalign) and cmdline-tools (apkanalyzer)
SDK_DIR="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
APKSIGNER_BIN="$(command -v apksigner || true)"
AAPT2_BIN="$(command -v aapt2 || true)"
AAPT_BIN="$(command -v aapt || true)"
ZIPALIGN_BIN="$(command -v zipalign || true)"
APKANALYZER_BIN="$(command -v apkanalyzer || true)"
READELF_BIN="$(command -v readelf || true)"
FILE_BIN="$(command -v file || true)"

if [[ -n "$SDK_DIR" && -d "$SDK_DIR/build-tools" ]]; then
    LATEST_BT="$(find "$SDK_DIR/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1 || true)"
    if [[ -n "$LATEST_BT" ]]; then
        [[ -z "$APKSIGNER_BIN" && -x "$LATEST_BT/apksigner" ]] && APKSIGNER_BIN="$LATEST_BT/apksigner"
        [[ -z "$AAPT2_BIN" && -x "$LATEST_BT/aapt2" ]] && AAPT2_BIN="$LATEST_BT/aapt2"
        [[ -z "$AAPT_BIN" && -x "$LATEST_BT/aapt" ]] && AAPT_BIN="$LATEST_BT/aapt"
        [[ -z "$ZIPALIGN_BIN" && -x "$LATEST_BT/zipalign" ]] && ZIPALIGN_BIN="$LATEST_BT/zipalign"
    fi
fi
if [[ -z "$APKANALYZER_BIN" && -n "$SDK_DIR" && -d "$SDK_DIR/cmdline-tools" ]]; then
    FOUND_AA="$(find "$SDK_DIR/cmdline-tools" -maxdepth 4 -type f -name apkanalyzer 2>/dev/null | sort -V | tail -n 1 || true)"
    [[ -n "$FOUND_AA" && -x "$FOUND_AA" ]] && APKANALYZER_BIN="$FOUND_AA"
fi

if [[ "$REQUIRE_TOOLS" -eq 1 ]]; then
    MISSING_TOOLS=()
    [[ -z "$APKSIGNER_BIN" ]] && MISSING_TOOLS+=("apksigner")
    [[ -z "$AAPT2_BIN" ]] && MISSING_TOOLS+=("aapt2")
    [[ -z "$ZIPALIGN_BIN" ]] && MISSING_TOOLS+=("zipalign")
    if [[ ${#MISSING_TOOLS[@]} -gt 0 ]]; then
        echo "ERROR: Required Android build-tools missing (--require-tools): ${MISSING_TOOLS[*]}" >&2
        exit 1
    fi
fi

python3 - "$APK_DIR" "$SUMS_FILE" "$REPORT_FILE" "$MIN_APK_BYTES" \
    "$APKSIGNER_BIN" "$AAPT2_BIN" "$AAPT_BIN" "$ZIPALIGN_BIN" "$APKANALYZER_BIN" "$READELF_BIN" "$FILE_BIN" \
    "$REQUIRE_SIGNED" "$EXPECTED_ABI_OVERRIDE" "$EXPECTED_CERT_SHA256" <<'PY'
import hashlib
import os
import re
import struct
import subprocess
import sys
import tempfile
import zipfile

(
    apk_dir,
    sums_file,
    report_file,
    min_bytes_s,
    apksigner_bin,
    aapt2_bin,
    aapt_bin,
    zipalign_bin,
    apkanalyzer_bin,
    readelf_bin,
    file_bin,
    req_signed_s,
    expected_abi_override,
    expected_cert_sha_raw,
) = sys.argv[1:]

min_bytes = int(min_bytes_s)
req_signed = req_signed_s == "1"
expected_abi_override = expected_abi_override.strip()
expected_cert_sha = re.sub(r"[^0-9a-fA-F]", "", expected_cert_sha_raw).lower()

ELF_MACHINES = {
    "armeabi-v7a": (40, 1),  # EM_ARM, ELFCLASS32
    "arm64-v8a": (183, 2),   # EM_AARCH64, ELFCLASS64
}

# Standard Android NDK/bionic system libraries guaranteed present on API 26+
ANDROID_SYSTEM_LIBS = {
    "libc.so",
    "libm.so",
    "libdl.so",
    "liblog.so",
    "libandroid.so",
    "libEGL.so",
    "libGLESv1_CM.so",
    "libGLESv2.so",
    "libGLESv3.so",
    "libvulkan.so",
    "libz.so",
    "libOpenSLES.so",
    "libOpenMAXAL.so",
    "libaaudio.so",
    "libjnigraphics.so",
    "libnativewindow.so",
    "libmediandk.so",
    "libstdc++.so",
    "libatomic.so",
}

def fmt_size(num: int) -> str:
    if num >= 1024 * 1024:
        return f"{num / (1024 * 1024):.2f} MB ({num} B)"
    if num >= 1024:
        return f"{num / 1024:.1f} KB ({num} B)"
    return f"{num} B"

def emit(line: str, lines: list[str]) -> None:
    print(line)
    lines.append(line)

apks = sorted(f for f in os.listdir(apk_dir) if f.endswith(".apk"))
if not apks:
    print(f"ERROR: No APK files found inside {apk_dir}", file=sys.stderr)
    sys.exit(1)

report_lines: list[str] = []
sum_lines: list[str] = []

for name in apks:
    path = os.path.join(apk_dir, name)
    apk_size = os.path.getsize(path)
    if apk_size < min_bytes:
        print(f"ERROR: {name} is suspiciously small ({apk_size} bytes < {min_bytes}).", file=sys.stderr)
        sys.exit(1)

    if "armv7" in name or "armeabi-v7a" in name:
        expected_abi, forbidden_abi = "armeabi-v7a", "arm64-v8a"
    elif "arm64" in name or "arm64-v8a" in name:
        expected_abi, forbidden_abi = "arm64-v8a", "armeabi-v7a"
    else:
        print(f"ERROR: Unrecognized ABI in APK filename: {name}", file=sys.stderr)
        sys.exit(1)

    if expected_abi_override and expected_abi != expected_abi_override:
        print(
            f"ERROR: APK {name} ABI ({expected_abi}) does not match --expect-abi ({expected_abi_override}).",
            file=sys.stderr,
        )
        sys.exit(1)

    emit(f"=== APK AUDIT REPORT: {name} ===", report_lines)
    emit(f"APK File Size        : {fmt_size(apk_size)}", report_lines)
    emit(f"Expected ABI         : {expected_abi}", report_lines)

    # 1. ZIP container & CRC32 integrity check + native ELF inspection
    try:
        with zipfile.ZipFile(path, "r") as zf:
            bad_entry = zf.testzip()
            if bad_entry is not None:
                print(f"ERROR: Corrupt CRC32 inside {name} at entry: {bad_entry}", file=sys.stderr)
                sys.exit(1)
            infos = zf.infolist()
            names_list = [i.filename for i in infos]
            emit(f"APK ZIP CRC32 Check  : PASS ({len(infos)} entries)", report_lines)

            dex_raw = dex_comp = dex_count = 0
            res_raw = res_comp = 0
            assets_raw = assets_comp = 0
            core_assets_raw = 0
            runtime_assets_raw = 0
            native_entries: list[tuple[str, int, int, str]] = []
            native_blobs: dict[str, bytes] = {}
            forbidden_hits: list[str] = []

            for info in infos:
                fn = info.filename
                if fn.startswith("classes") and fn.endswith(".dex"):
                    dex_count += 1
                    dex_raw += info.file_size
                    dex_comp += info.compress_size
                elif fn == "resources.arsc" or fn.startswith("res/"):
                    res_raw += info.file_size
                    res_comp += info.compress_size
                elif fn.startswith("assets/"):
                    assets_raw += info.file_size
                    assets_comp += info.compress_size
                    if fn.startswith("assets/launcher-core/"):
                        core_assets_raw += info.file_size
                    if fn.startswith("assets/runtime/") or fn.startswith("assets/offline-pack/"):
                        runtime_assets_raw += info.file_size
                elif fn.startswith(f"lib/{forbidden_abi}/") or (
                    fn.startswith("lib/") and not fn.startswith(f"lib/{expected_abi}/") and fn.endswith(".so")
                ):
                    forbidden_hits.append(fn)
                elif fn.startswith(f"lib/{expected_abi}/") and fn.endswith(".so"):
                    data = zf.read(fn)
                    if len(data) < 4096 or data[:4] != b"\x7fELF":
                        print(f"ERROR: Invalid or tiny native library {name}:{fn} ({len(data)} bytes)", file=sys.stderr)
                        sys.exit(1)
                    elf_class = data[4]
                    e_machine = struct.unpack_from("<H", data, 18)[0]
                    exp_mach, exp_cls = ELF_MACHINES[expected_abi]
                    if e_machine != exp_mach or elf_class != exp_cls:
                        print(
                            f"ERROR: Wrong ELF architecture in {name}:{fn} "
                            f"(class={elf_class}, machine={e_machine}, expected class={exp_cls}, machine={exp_mach})",
                            file=sys.stderr,
                        )
                        sys.exit(1)
                    elf_p_align = "unknown"
                    e_phoff = struct.unpack_from("<I" if elf_class == 1 else "<Q", data, 28 if elf_class == 1 else 32)[0]
                    e_phentsize = struct.unpack_from("<H", data, 42 if elf_class == 1 else 54)[0]
                    e_phnum = struct.unpack_from("<H", data, 44 if elf_class == 1 else 56)[0]
                    pt_load_aligns: list[int] = []
                    for idx in range(e_phnum):
                        ph_off = e_phoff + idx * e_phentsize
                        if ph_off + e_phentsize > len(data):
                            break
                        p_type = struct.unpack_from("<I", data, ph_off)[0]
                        if p_type == 1:  # PT_LOAD
                            p_align = struct.unpack_from("<I" if elf_class == 1 else "<Q", data, ph_off + (28 if elf_class == 1 else 48))[0]
                            pt_load_aligns.append(p_align)
                    if pt_load_aligns:
                        min_align = min(pt_load_aligns)
                        elf_p_align = f"align={min_align}"
                        if expected_abi == "arm64-v8a" and min_align < 16384:
                            emit(f"WARNING              : {name}:{fn} PT_LOAD align={min_align} (< 16384)", report_lines)
                        elif expected_abi == "armeabi-v7a" and min_align > 4096 and min_align % 4096 != 0:
                            emit(f"WARNING              : {name}:{fn} PT_LOAD align={min_align} (not 4KB multiple)", report_lines)
                    elf_note = f"ELF{32 if elf_class == 1 else 64} OK (machine={e_machine}, {elf_p_align})"
                    native_entries.append((fn, info.file_size, info.compress_size, elf_note))
                    native_blobs[os.path.basename(fn)] = data

            has_manifest = "AndroidManifest.xml" in names_list
            has_resources = "resources.arsc" in names_list
            res_info = next((i for i in infos if i.filename == "resources.arsc"), None)
            has_defaults = "assets/config/launcher_defaults.json" in names_list
            meta_mf = [n for n in names_list if n.upper() == "META-INF/MANIFEST.MF"]
            meta_sf = [n for n in names_list if n.startswith("META-INF/") and n.upper().endswith(".SF")]
            meta_sig = [n for n in names_list if n.startswith("META-INF/") and n.upper().endswith((".RSA", ".DSA", ".EC"))]
            has_v1_sig = bool(meta_mf and meta_sf and meta_sig)
    except zipfile.BadZipFile as exc:
        print(f"ERROR: {name} is NOT a valid ZIP/APK archive: {exc}", file=sys.stderr)
        sys.exit(1)

    if not has_manifest or not has_resources or dex_count == 0:
        print(
            f"ERROR: Incomplete APK {name} (manifest={has_manifest}, resources={has_resources}, dex={dex_count})",
            file=sys.stderr,
        )
        sys.exit(1)
    if res_info is not None and res_info.compress_type != zipfile.ZIP_STORED:
        print(
            f"ERROR: resources.arsc in {name} is compressed (type={res_info.compress_type}); Android 11+ requires ZIP_STORED.",
            file=sys.stderr,
        )
        sys.exit(1)
    emit("resources.arsc align : ZIP_STORED (uncompressed)", report_lines)

    # 2. Verbose zipalign check
    if zipalign_bin:
        za = subprocess.run([zipalign_bin, "-c", "-v", "4", path], capture_output=True, text=True)
        if za.returncode != 0:
            print(f"ERROR: zipalign -c -v 4 failed on {name}:\n{za.stdout}\n{za.stderr}", file=sys.stderr)
            sys.exit(1)
        emit("zipalign -c -v 4     : PASS", report_lines)
    else:
        emit("zipalign -c -v 4     : SKIPPED (zipalign not installed)", report_lines)

    if forbidden_hits:
        print(f"ERROR: ABI contamination detected in {name}: {forbidden_hits}", file=sys.stderr)
        sys.exit(1)

    native_names = set(native_blobs.keys())
    for req_so in ("libnexora_renderer.so", "libc++_shared.so"):
        if req_so not in native_names:
            print(f"ERROR: Missing required lib/{expected_abi}/{req_so} in {name}", file=sys.stderr)
            sys.exit(1)

    # 3. readelf DT_NEEDED + file inspection on every packaged .so
    if readelf_bin or file_bin:
        with tempfile.TemporaryDirectory(prefix="nx-so-audit-") as tmp_dir:
            missing_needed: list[str] = []
            for so_name, blob in sorted(native_blobs.items()):
                so_path = os.path.join(tmp_dir, so_name)
                with open(so_path, "wb") as sf:
                    sf.write(blob)
                if file_bin:
                    f_res = subprocess.run([file_bin, "-b", so_path], capture_output=True, text=True)
                    desc = (f_res.stdout or "").strip()
                    if expected_abi == "armeabi-v7a" and ("64-bit" in desc or "aarch64" in desc.lower() or "arm" not in desc.lower()):
                        print(f"ERROR: file check mismatch for {name}:{so_name}: {desc}", file=sys.stderr)
                        sys.exit(1)
                    if expected_abi == "arm64-v8a" and ("32-bit" in desc or "aarch64" not in desc.lower()):
                        print(f"ERROR: file check mismatch for {name}:{so_name}: {desc}", file=sys.stderr)
                        sys.exit(1)
                    emit(f"file ({so_name})   : {desc}", report_lines)
                if readelf_bin:
                    d_res = subprocess.run([readelf_bin, "-d", so_path], capture_output=True, text=True)
                    dyn_out = d_res.stdout or ""
                    if "TEXTREL" in dyn_out:
                        print(
                            f"ERROR: Forbidden TEXTREL (text relocation) detected in {name}:{so_name}; Android 6.0+ rejects loading it.",
                            file=sys.stderr,
                        )
                        sys.exit(1)
                    needed = re.findall(r"Shared library: \[([^\]]+)\]", dyn_out)
                    emit(f"DT_NEEDED ({so_name}): {', '.join(needed) if needed else 'none'}", report_lines)
                    for dep in needed:
                        if dep not in ANDROID_SYSTEM_LIBS and dep not in native_names:
                            missing_needed.append(f"{so_name} -> {dep}")
            if missing_needed:
                print(
                    f"ERROR: Unsatisfied native DT_NEEDED dependencies in {name}: {missing_needed}",
                    file=sys.stderr,
                )
                sys.exit(1)
    else:
        emit("readelf/file check   : SKIPPED (tools not installed)", report_lines)

    native_raw = sum(n[1] for n in native_entries)
    native_comp = sum(n[2] for n in native_entries)

    emit("AndroidManifest.xml  : OK", report_lines)
    emit(f"APK Completeness     : STANDALONE (dex={dex_count}, resources.arsc=OK)", report_lines)
    emit(f"DEX ({dex_count} files)       : raw {fmt_size(dex_raw)} | compressed {fmt_size(dex_comp)}", report_lines)
    emit(f"Resources (res+arsc) : raw {fmt_size(res_raw)} | compressed {fmt_size(res_comp)}", report_lines)
    emit(f"Assets (total)       : raw {fmt_size(assets_raw)} | compressed {fmt_size(assets_comp)}", report_lines)
    emit(f"  - launcher-core    : raw {fmt_size(core_assets_raw)}", report_lines)
    emit(f"  - bundled runtime  : raw {fmt_size(runtime_assets_raw)} ({'bundled' if runtime_assets_raw > 0 else 'First Download per-ABI'})", report_lines)
    emit(f"  - launcher defaults: {'OK' if has_defaults else 'MISSING'}", report_lines)
    emit(f"Native Libs ({len(native_entries)} .so)  : raw {fmt_size(native_raw)} | compressed {fmt_size(native_comp)}", report_lines)
    for fn, r_sz, c_sz, elf_note in sorted(native_entries):
        emit(f"  - {fn}: raw {fmt_size(r_sz)} | comp {fmt_size(c_sz)} | {elf_note}", report_lines)

    # 4. Manifest badging & xmltree inspection via aapt2 / aapt / apkanalyzer
    if aapt2_bin:
        res = subprocess.run([aapt2_bin, "dump", "badging", path], capture_output=True, text=True)
        if res.returncode != 0:
            print(f"ERROR: aapt2 dump badging failed on {name}:\n{res.stderr}", file=sys.stderr)
            sys.exit(1)
        out = res.stdout
        vc_match = re.search(r"versionCode='(\d+)'", out)
        pkg_match = re.search(r"package: name='([^']+)'", out)
        expected_offset = 1000 if expected_abi == "armeabi-v7a" else 2000
        for line in out.splitlines():
            if line.startswith(("package:", "sdkVersion:", "targetSdkVersion:", "native-code:", "uses-gl-es:", "supports-screens:")):
                emit(f"aapt2                : {line}", report_lines)
        if pkg_match:
            pkg_name = pkg_match.group(1)
            if pkg_name not in ("com.nexora.launcher", "com.nexora.launcher.debug"):
                print(
                    f"ERROR: Unexpected package ID '{pkg_name}' in {name} (expected com.nexora.launcher or com.nexora.launcher.debug).",
                    file=sys.stderr,
                )
                sys.exit(1)
        if vc_match:
            vc_val = int(vc_match.group(1))
            if vc_val < expected_offset or vc_val >= expected_offset + 1000:
                print(
                    f"ERROR: Unexpected versionCode={vc_val} for {expected_abi} in {name} "
                    f"(expected {expected_offset}..{expected_offset + 999}).",
                    file=sys.stderr,
                )
                sys.exit(1)
        if "split=" in out:
            print(f"ERROR: {name} unexpectedly declares a split APK dependency.", file=sys.stderr)
            sys.exit(1)
        if f"'{expected_abi}'" not in out:
            print(f"ERROR: aapt2 native-code does not match {expected_abi} in {name}.", file=sys.stderr)
            sys.exit(1)
        xml_res = subprocess.run(
            [aapt2_bin, "dump", "xmltree", "--file", "AndroidManifest.xml", path],
            capture_output=True,
            text=True,
        )
        if xml_res.returncode != 0:
            print(f"ERROR: aapt2 dump xmltree failed on {name}:\n{xml_res.stderr}", file=sys.stderr)
            sys.exit(1)
        NS_PREFIX = r"(?:http://schemas\.android\.com/apk/res/android:|android:)"
        enl = re.search(
            rf"A:\s+{NS_PREFIX}extractNativeLibs(?:\([^)]*\))?=(?:\([^)]*\))?(0x[0-9a-fA-F]+|true|false)",
            xml_res.stdout,
        )
        if enl:
            enl_val = enl.group(1)
            emit(f"extractNativeLibs    : {enl_val}", report_lines)
            if enl_val in ("0x0", "false"):
                print(f"ERROR: extractNativeLibs is false in {name}; expected true for legacy jniLibs packaging.", file=sys.stderr)
                sys.exit(1)
        else:
            emit("extractNativeLibs    : NOT EXPLICIT (defaults to AGP packaging)", report_lines)
        if re.search(
            rf"A:\s+{NS_PREFIX}testOnly(?:\([^)]*\))?=(?:\([^)]*\))?(0xffffffff|true|0x1)\b",
            xml_res.stdout,
        ):
            print(f"ERROR: {name} has android:testOnly=true; PackageInstaller rejects sideloading.", file=sys.stderr)
            sys.exit(1)
        # Android 12+ requires explicit android:exported on every activity/activity-alias/service/receiver with <intent-filter>.
        # NOTE: aapt2 (build-tools 35+) prints full namespace URI "http://schemas.android.com/apk/res/android:<attr>",
        # while legacy aapt prints "android:<attr>". Match both forms accurately.
        def parse_xmltree_components(xml_text: str) -> list[tuple[str, str, str | None, bool]]:
            attr_name_re = re.compile(rf"^A:\s+{NS_PREFIX}name(?:\([^)]*\))?=\"([^\"]+)\"")
            attr_exported_re = re.compile(
                rf"^A:\s+{NS_PREFIX}exported(?:\([^)]*\))?=(?:\([^)]*\))?(0xffffffff|0x0|0x1|true|false)\b"
            )
            found: list[tuple[str, str, str | None, bool]] = []
            cur_tag: str | None = None
            cur_indent = -1
            cur_name = ""
            cur_exported: str | None = None
            cur_has_filter = False
            child_elem_indent: int | None = None

            def flush() -> None:
                nonlocal cur_tag, cur_indent, cur_name, cur_exported, cur_has_filter, child_elem_indent
                if cur_tag is not None:
                    found.append((cur_tag, cur_name or "<unnamed>", cur_exported, cur_has_filter))
                cur_tag = None
                cur_indent = -1
                cur_name = ""
                cur_exported = None
                cur_has_filter = False
                child_elem_indent = None

            for raw_line in xml_text.splitlines():
                stripped = raw_line.lstrip(" ")
                if not stripped:
                    continue
                indent = len(raw_line) - len(stripped)
                if cur_tag is not None:
                    if indent <= cur_indent and (stripped.startswith("E: ") or stripped.startswith("A: ")):
                        flush()
                    elif child_elem_indent is not None and indent <= child_elem_indent and stripped.startswith("E: "):
                        child_elem_indent = None
                m_el = re.match(r"E:\s+(activity-alias|activity|service|receiver)\b", stripped)
                if m_el:
                    if cur_tag is not None:
                        flush()
                    cur_tag = m_el.group(1)
                    cur_indent = indent
                    cur_name = ""
                    cur_exported = None
                    cur_has_filter = False
                    child_elem_indent = None
                    continue
                if cur_tag is not None:
                    if stripped.startswith("E: "):
                        if child_elem_indent is None:
                            child_elem_indent = indent
                        if re.match(r"E:\s+intent-filter\b", stripped):
                            cur_has_filter = True
                    elif child_elem_indent is None and stripped.startswith("A: "):
                        m_nm = attr_name_re.match(stripped)
                        if m_nm:
                            cur_name = m_nm.group(1)
                        else:
                            m_ex = attr_exported_re.match(stripped)
                            if m_ex:
                                raw_v = m_ex.group(1)
                                cur_exported = "true" if raw_v in ("true", "0xffffffff", "0x1") else "false"
            flush()
            return found

        components = parse_xmltree_components(xml_res.stdout)

        missing_exported: list[str] = []
        emit(f"Manifest Components  : {len(components)} found in extracted AndroidManifest.xml", report_lines)
        for tag, comp_name, exp_val, has_if in components:
            exp_label = exp_val if exp_val is not None else "MISSING"
            emit(f"  - <{tag}> {comp_name} | exported={exp_label} | intent-filter={has_if}", report_lines)
            if has_if and exp_val is None:
                missing_exported.append(f"<{tag}> {comp_name}")
        if missing_exported:
            print(
                f"ERROR: Components with <intent-filter> missing android:exported in {name}: {', '.join(missing_exported)}",
                file=sys.stderr,
            )
            sys.exit(1)
        emit("exported check       : PASS (all intent-filter components have explicit android:exported)", report_lines)
    elif aapt_bin:
        res = subprocess.run([aapt_bin, "dump", "badging", path], capture_output=True, text=True)
        if res.returncode == 0:
            for line in res.stdout.splitlines():
                if line.startswith(("package:", "sdkVersion:", "targetSdkVersion:", "native-code:")):
                    emit(f"aapt                 : {line}", report_lines)
    else:
        emit("aapt2                : SKIPPED (aapt2 not installed in environment)", report_lines)

    if apkanalyzer_bin:
        aa = subprocess.run([apkanalyzer_bin, "apk", "summary", path], capture_output=True, text=True)
        if aa.returncode != 0:
            print(f"ERROR: apkanalyzer apk summary failed on {name}:\n{aa.stderr}", file=sys.stderr)
            sys.exit(1)
        emit(f"apkanalyzer summary  : {aa.stdout.strip()}", report_lines)
    else:
        emit("apkanalyzer summary  : SKIPPED (apkanalyzer not installed)", report_lines)

    # 5. Cryptographic signature verification via apksigner + optional cert SHA-256 pinning
    v1_entries_desc = (
        f"PRESENT ({', '.join(sorted(meta_mf + meta_sf + meta_sig))})"
        if has_v1_sig
        else f"MISSING (MANIFEST.MF={bool(meta_mf)}, .SF={bool(meta_sf)}, .RSA/.DSA/.EC={bool(meta_sig)})"
    )
    emit(f"META-INF v1 entries  : {v1_entries_desc}", report_lines)

    is_signed = False
    v1_ok = False
    v2_ok = False
    v3_ok = False
    signer_sha256 = ""

    if apksigner_bin:
        res_default = subprocess.run(
            [apksigner_bin, "verify", "--verbose", "--print-certs", path],
            capture_output=True,
            text=True,
        )
        res_v1 = subprocess.run(
            [apksigner_bin, "verify", "--min-sdk-version", "21", "--max-sdk-version", "23", "--verbose", "--print-certs", path],
            capture_output=True,
            text=True,
        )
        res_v2 = subprocess.run(
            [apksigner_bin, "verify", "--min-sdk-version", "24", "--max-sdk-version", "27", "--verbose", "--print-certs", path],
            capture_output=True,
            text=True,
        )

        v1_ok = (
            res_v1.returncode == 0
            and "Verified using v1 scheme (JAR signing): true" in res_v1.stdout
            and has_v1_sig
        )
        v2_ok = (
            res_v2.returncode == 0
            and "Verified using v2 scheme (APK Signature Scheme v2): true" in res_v2.stdout
        )
        v3_ok = "Verified using v3 scheme (APK Signature Scheme v3): true" in res_default.stdout

        m_cert = re.search(r"Signer #1 certificate SHA-256 digest:\s*([0-9a-fA-F:]+)", res_default.stdout)
        if m_cert:
            signer_sha256 = re.sub(r"[^0-9a-fA-F]", "", m_cert.group(1)).lower()

        if res_default.returncode == 0:
            is_signed = True
            emit("apksigner verify     : PASS (Android 8.0+ / manifest minSdk)", report_lines)
            for line in res_default.stdout.splitlines():
                if any(k in line for k in ("Verified using", "Signer #1 certificate DN:", "Signer #1 certificate SHA-256")):
                    emit(f"  {line.strip()}", report_lines)
        else:
            emit("apksigner verify     : FAIL (UNSIGNED or INVALID SIGNATURE)", report_lines)
            err_detail = (res_default.stderr or res_default.stdout).strip().splitlines()[:4]
            for line in err_detail:
                emit(f"  {line}", report_lines)

        emit(
            f"v1 (JAR) scheme      : {'PASS (verified API 21-23)' if v1_ok else 'FAIL (missing or invalid JAR signature)'}",
            report_lines,
        )
        emit(
            f"v2 (APK Sig v2)      : {'PASS (verified API 24-27)' if v2_ok else 'FAIL (missing or invalid v2 signature)'}",
            report_lines,
        )
        emit(f"v3 (APK Sig v3)      : {'PASS' if v3_ok else 'ABSENT (optional)'}", report_lines)

        if req_signed:
            if res_default.returncode != 0:
                print(f"ERROR: {name} failed apksigner verification and --require-signed is active.", file=sys.stderr)
                sys.exit(1)
            if not (v1_ok and v2_ok):
                print(
                    f"ERROR: {name} must have BOTH valid v1 and v2 signatures (v1={v1_ok}, v2={v2_ok}, meta_inf_v1={has_v1_sig}).",
                    file=sys.stderr,
                )
                sys.exit(1)

        if expected_cert_sha:
            if not signer_sha256:
                print(f"ERROR: Could not extract Signer #1 SHA-256 digest from {name}.", file=sys.stderr)
                sys.exit(1)
            if signer_sha256 != expected_cert_sha:
                print(
                    f"ERROR: SIGNING CERTIFICATE MISMATCH in {name}!\n"
                    f"  Expected SHA-256: {expected_cert_sha}\n"
                    f"  Actual   SHA-256: {signer_sha256}\n"
                    f"  Installing this APK over an existing install WILL FAIL with INSTALL_FAILED_UPDATE_INCOMPATIBLE.",
                    file=sys.stderr,
                )
                sys.exit(1)
            emit(f"Cert Pin Check       : PASS (matches expected SHA-256)", report_lines)
    else:
        with open(path, "rb") as fh:
            has_v2_v3_sig = b"APK Sig Block 42" in fh.read()
        is_signed = has_v2_v3_sig or has_v1_sig
        v1_ok = has_v1_sig
        v2_ok = has_v2_v3_sig
        sig_label = (
            f"MARKER FOUND (v1={v1_ok}, v2/v3={v2_ok}; apksigner unavailable)"
            if is_signed
            else "UNSIGNED (cannot install on Android without signing)"
        )
        emit(f"APK Signature        : {sig_label}", report_lines)
        if req_signed and not (v1_ok and v2_ok):
            print(
                f"ERROR: {name} failed signature marker check under --require-signed (v1={v1_ok}, v2/v3={v2_ok}).",
                file=sys.stderr,
            )
            sys.exit(1)

    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    digest = h.hexdigest()
    emit(f"SHA-256              : {digest}", report_lines)
    emit(f"ABI Verification     : PASS (strict {expected_abi}, zero cross-ABI contamination)", report_lines)
    emit("", report_lines)
    sum_lines.append(f"{digest}  {name}")

if sums_file:
    with open(sums_file, "w", encoding="utf-8") as fh:
        fh.write("\n".join(sum_lines) + ("\n" if sum_lines else ""))

if report_file:
    with open(report_file, "w", encoding="utf-8") as fh:
        fh.write("\n".join(report_lines) + "\n")
PY
