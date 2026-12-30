#!/usr/bin/env bash
set -euo pipefail

# Verifies that each generated APK strictly contains native libraries
# matching its declared ABI — zero cross-contamination between 32-bit and 64-bit.

APK_DIR="${1:-app/build/outputs/apk/debug}"

if [[ ! -d "$APK_DIR" ]]; then
    echo "ERROR: APK output directory not found: $APK_DIR" >&2
    exit 1
fi

FOUND=0
for APK in "$APK_DIR"/*.apk; do
    [[ -f "$APK" ]] || continue
    FOUND=1
    NAME="$(basename "$APK")"

    if [[ "$NAME" == *"armeabi-v7a"* ]]; then
        EXPECTED_ABI="armeabi-v7a"
        FORBIDDEN_ABI="arm64-v8a"
    elif [[ "$NAME" == *"arm64-v8a"* ]]; then
        EXPECTED_ABI="arm64-v8a"
        FORBIDDEN_ABI="armeabi-v7a"
    else
        echo "WARNING: Skipping APK with unrecognized ABI suffix: $NAME"
        continue
    fi

    echo "==> Inspecting $NAME (expected=$EXPECTED_ABI, forbidden=$FORBIDDEN_ABI)"
    ENTRIES="$(unzip -Z1 "$APK" | grep '^lib/' || true)"

    if ! echo "$ENTRIES" | grep -q "^lib/$EXPECTED_ABI/libnexora_core.so$"; then
        echo "ERROR: $NAME is missing lib/$EXPECTED_ABI/libnexora_core.so" >&2
        exit 1
    fi

    if ! echo "$ENTRIES" | grep -q "^lib/$EXPECTED_ABI/libnexora_renderer.so$"; then
        echo "ERROR: $NAME is missing lib/$EXPECTED_ABI/libnexora_renderer.so" >&2
        exit 1
    fi

    if echo "$ENTRIES" | grep -q "^lib/$FORBIDDEN_ABI/"; then
        echo "ERROR: ABI contamination detected in $NAME! Found $FORBIDDEN_ABI libraries." >&2
        exit 1
    fi

    echo "    OK: Pure $EXPECTED_ABI native payload verified."
done

if [[ "$FOUND" -eq 0 ]]; then
    echo "ERROR: No APK files found inside $APK_DIR" >&2
    exit 1
fi
