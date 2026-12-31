#!/usr/bin/env bash
set -euo pipefail

# Verifies strict ABI isolation, ELF architecture, non-empty native libraries,
# SHA-256 checksums, and emits a detailed APK component size audit report.
#
# Usage:
#   bash scripts/verify-abi.sh <apk_dir> [sha256_file] [audit_report_file]

APK_DIR="${1:-app/build/outputs/apk/release}"
SUMS_FILE="${2:-}"
REPORT_FILE="${3:-}"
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

python3 - "$APK_DIR" "$SUMS_FILE" "$REPORT_FILE" "$MIN_APK_BYTES" <<'PY'
import hashlib
import os
import struct
import sys
import zipfile

apk_dir, sums_file, report_file, min_bytes = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])

ELF_MACHINES = {
    "armeabi-v7a": (40, 1),  # EM_ARM, ELFCLASS32
    "arm64-v8a": (183, 2),   # EM_AARCH64, ELFCLASS64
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

    if "armeabi-v7a" in name:
        expected_abi, forbidden_abi = "armeabi-v7a", "arm64-v8a"
    elif "arm64-v8a" in name:
        expected_abi, forbidden_abi = "arm64-v8a", "armeabi-v7a"
    else:
        emit(f"WARNING: Skipping unrecognized APK filename ABI: {name}", report_lines)
        continue

    emit(f"=== APK AUDIT REPORT: {name} ===", report_lines)
    emit(f"APK File Size        : {fmt_size(apk_size)}", report_lines)
    emit(f"Expected ABI         : {expected_abi}", report_lines)

    dex_raw = dex_comp = dex_count = 0
    res_raw = res_comp = 0
    assets_raw = assets_comp = 0
    core_assets_raw = 0
    runtime_assets_raw = 0
    native_entries: list[tuple[str, int, int, str]] = []
    forbidden_hits: list[str] = []

    with zipfile.ZipFile(path, "r") as zf:
        infos = zf.infolist()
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
                if fn.startswith("assets/runtime/"):
                    runtime_assets_raw += info.file_size
            elif fn.startswith(f"lib/{forbidden_abi}/"):
                forbidden_hits.append(fn)
            elif fn.startswith(f"lib/{expected_abi}/") and fn.endswith(".so"):
                data = zf.read(fn)
                elf_note = "NON-ELF"
                if len(data) >= 20 and data[:4] == b"\x7fELF":
                    elf_class = data[4]
                    e_machine = struct.unpack_from("<H", data, 18)[0]
                    exp_mach, exp_cls = ELF_MACHINES[expected_abi]
                    if e_machine == exp_mach and elf_class == exp_cls:
                        elf_note = f"ELF{32 if elf_class == 1 else 64} OK (machine={e_machine})"
                    else:
                        print(
                            f"ERROR: Wrong ELF architecture in {name}:{fn} "
                            f"(class={elf_class}, machine={e_machine}, expected class={exp_cls}, machine={exp_mach})",
                            file=sys.stderr,
                        )
                        sys.exit(1)
                else:
                    print(f"ERROR: Invalid or empty native library {name}:{fn} ({len(data)} bytes)", file=sys.stderr)
                    sys.exit(1)
                if len(data) < 4096:
                    print(f"ERROR: Native library {name}:{fn} is suspiciously tiny ({len(data)} bytes)", file=sys.stderr)
                    sys.exit(1)
                native_entries.append((fn, info.file_size, info.compress_size, elf_note))

        has_manifest = "AndroidManifest.xml" in zf.namelist()
        has_defaults = "assets/config/launcher_defaults.json" in zf.namelist()

    if forbidden_hits:
        print(f"ERROR: ABI contamination detected in {name}: {forbidden_hits}", file=sys.stderr)
        sys.exit(1)

    native_names = {os.path.basename(n[0]) for n in native_entries}
    if "libnexora_renderer.so" not in native_names:
        print(f"ERROR: Missing required lib/{expected_abi}/libnexora_renderer.so in {name}", file=sys.stderr)
        sys.exit(1)

    native_raw = sum(n[1] for n in native_entries)
    native_comp = sum(n[2] for n in native_entries)

    emit(f"AndroidManifest.xml  : {'OK' if has_manifest else 'MISSING'}", report_lines)
    emit(f"DEX ({dex_count} files)       : raw {fmt_size(dex_raw)} | compressed {fmt_size(dex_comp)}", report_lines)
    emit(f"Resources (res+arsc) : raw {fmt_size(res_raw)} | compressed {fmt_size(res_comp)}", report_lines)
    emit(f"Assets (total)       : raw {fmt_size(assets_raw)} | compressed {fmt_size(assets_comp)}", report_lines)
    emit(f"  - launcher-core    : raw {fmt_size(core_assets_raw)}", report_lines)
    emit(f"  - bundled runtime  : raw {fmt_size(runtime_assets_raw)} ({'bundled' if runtime_assets_raw > 0 else 'First Download per-ABI'})", report_lines)
    emit(f"  - launcher defaults: {'OK' if has_defaults else 'MISSING'}", report_lines)
    emit(f"Native Libs ({len(native_entries)} .so)  : raw {fmt_size(native_raw)} | compressed {fmt_size(native_comp)}", report_lines)
    for fn, r_sz, c_sz, elf_note in sorted(native_entries):
        emit(f"  - {fn}: raw {fmt_size(r_sz)} | comp {fmt_size(c_sz)} | {elf_note}", report_lines)

    emit("Dependency Notes     :", report_lines)
    emit("  - libnexora_jvm_host.so : NOT separate (nexora_jvm_host.cpp is compiled into libnexora_renderer.so)", report_lines)
    if runtime_assets_raw == 0:
        emit("  - OpenJDK runtime       : NOT bundled in APK (fetched per-ABI via First Download)", report_lines)
    emit("  - Minecraft game data   : NOT bundled in APK (fetched via First Download)", report_lines)

    with open(path, "rb") as fh:
        raw_tail = fh.read()
        has_v2_v3_sig = b"APK Sig Block 42" in raw_tail

    with zipfile.ZipFile(path, "r") as zf:
        has_v1_sig = any(
            n.startswith("META-INF/") and n.upper().endswith((".RSA", ".DSA", ".EC"))
            for n in zf.namelist()
        )
    if has_v2_v3_sig or has_v1_sig:
        sig_label = f"SIGNED ({'v2/v3' if has_v2_v3_sig else ''}{' + ' if has_v2_v3_sig and has_v1_sig else ''}{'v1' if has_v1_sig else ''})"
    else:
        sig_label = "UNSIGNED (cannot install on Android without signing)"

    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    digest = h.hexdigest()
    emit(f"APK Signature        : {sig_label}", report_lines)
    emit(f"SHA-256              : {digest}", report_lines)
    emit(f"ABI Verification     : PASS (strict {expected_abi}, zero {forbidden_abi} contamination)", report_lines)
    emit("", report_lines)
    sum_lines.append(f"{digest}  {name}")

if sums_file:
    with open(sums_file, "w", encoding="utf-8") as fh:
        fh.write("\n".join(sum_lines) + ("\n" if sum_lines else ""))

if report_file:
    with open(report_file, "w", encoding="utf-8") as fh:
        fh.write("\n".join(report_lines) + "\n")
PY
