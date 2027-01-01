#!/usr/bin/env bash
set -euo pipefail

# Installs an APK over ADB, captures exact PackageManager failure output and
# relevant logcat lines, and maps the failure code to the root cause.
#
# Usage:
#   bash scripts/diagnose-install.sh <path/to/Xora-Launcher-armv7-debug.apk>

APK_FILE="${1:-}"
if [[ -z "$APK_FILE" || ! -f "$APK_FILE" ]]; then
    echo "Usage: bash scripts/diagnose-install.sh <path/to/Xora-Launcher-armv7-debug.apk>" >&2
    exit 1
fi

if ! command -v adb >/dev/null 2>&1; then
    echo "ERROR: adb is not installed in PATH." >&2
    exit 1
fi

LOG_FILE="install-diagnostic-$(date +%Y%m%d-%H%M%S).log"
echo "=== Device Info ===" | tee "$LOG_FILE"
adb shell getprop ro.product.model 2>&1 | tee -a "$LOG_FILE" || true
adb shell getprop ro.build.version.release 2>&1 | tee -a "$LOG_FILE" || true
adb shell getprop ro.build.version.sdk 2>&1 | tee -a "$LOG_FILE" || true
adb shell getprop ro.product.cpu.abilist 2>&1 | tee -a "$LOG_FILE" || true
adb shell getprop ro.product.cpu.abilist32 2>&1 | tee -a "$LOG_FILE" || true
adb shell df -h /data 2>&1 | tee -a "$LOG_FILE" || true

adb logcat -c || true
echo "" | tee -a "$LOG_FILE"
echo "=== Running: adb install -r $APK_FILE ===" | tee -a "$LOG_FILE"
set +e
OUT="$(adb install -r "$APK_FILE" 2>&1)"
RC=$?
set -e
echo "$OUT" | tee -a "$LOG_FILE"

echo "" | tee -a "$LOG_FILE"
echo "=== PackageManager Logcat ===" | tee -a "$LOG_FILE"
adb logcat -d -s PackageManager:* PackageInstaller:* Finsky:* | tail -n 80 | tee -a "$LOG_FILE" || true

echo "" | tee -a "$LOG_FILE"
echo "=== Diagnosis ===" | tee -a "$LOG_FILE"
if [[ $RC -eq 0 ]]; then
    echo "SUCCESS: APK installed cleanly." | tee -a "$LOG_FILE"
    exit 0
fi

case "$OUT" in
    *INSTALL_FAILED_UPDATE_INCOMPATIBLE*)
        echo "ROOT CAUSE: INSTALL_FAILED_UPDATE_INCOMPATIBLE — Signing certificate does not match the installed app. Restore the exact keystore via GitHub Secrets." | tee -a "$LOG_FILE" ;;
    *INSTALL_FAILED_VERSION_DOWNGRADE*)
        echo "ROOT CAUSE: INSTALL_FAILED_VERSION_DOWNGRADE — Installed app has a higher versionCode (e.g., arm64=2100 vs armv7=1100, or newer build)." | tee -a "$LOG_FILE" ;;
    *INSTALL_FAILED_NO_MATCHING_ABIS*)
        echo "ROOT CAUSE: INSTALL_FAILED_NO_MATCHING_ABIS — Device does not support armeabi-v7a (64-bit-only Android 14/15 device). Install arm64 APK instead." | tee -a "$LOG_FILE" ;;
    *INSTALL_FAILED_OLDER_SDK*)
        echo "ROOT CAUSE: INSTALL_FAILED_OLDER_SDK — Device Android API level is below minSdk=26." | tee -a "$LOG_FILE" ;;
    *INSTALL_PARSE_FAILED_NO_CERTIFICATES*)
        echo "ROOT CAUSE: INSTALL_PARSE_FAILED_NO_CERTIFICATES — APK is unsigned or signature scheme missing." | tee -a "$LOG_FILE" ;;
    *INSTALL_FAILED_INVALID_APK*)
        echo "ROOT CAUSE: INSTALL_FAILED_INVALID_APK — Corrupt ZIP/manifest/resources.arsc or invalid zipalign." | tee -a "$LOG_FILE" ;;
    *INSTALL_FAILED_MISSING_SHARED_LIBRARY*)
        echo "ROOT CAUSE: INSTALL_FAILED_MISSING_SHARED_LIBRARY — Missing required native or system shared library." | tee -a "$LOG_FILE" ;;
    *INSTALL_FAILED_INSUFFICIENT_STORAGE*)
        echo "ROOT CAUSE: INSTALL_FAILED_INSUFFICIENT_STORAGE — Not enough free space on /data (~3x APK size recommended for 123 MB APK)." | tee -a "$LOG_FILE" ;;
    *)
        echo "UNKNOWN FAILURE (rc=$RC). Inspect full output saved in $LOG_FILE." | tee -a "$LOG_FILE" ;;
esac
exit $RC
