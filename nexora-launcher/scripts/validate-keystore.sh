#!/usr/bin/env bash
set -euo pipefail

# Strict, secret-safe Android keystore validator for CI and local builds.
# Reads secrets strictly from environment variables (never CLI arguments or logs).
#
# Usage:
#   bash scripts/validate-keystore.sh --mode <release|debug> [--out /path/to/keystore.jks]
#
# Exit codes:
#   0   Valid (all 4 secrets configured and cryptographically verified)
#   10  Not configured (all 4 secrets empty)
#   20  Missing Secret (partial configuration; exact missing names printed)
#   30  Invalid Base64
#   31  Invalid keystore (empty, corrupt, or unrecognized format)
#   32  Wrong keystore password
#   33  Invalid alias (alias does not exist in keystore)
#   34  Missing PrivateKeyEntry (alias exists but holds no private key)
#   35  Invalid key password
#   36  Other keytool validation failure
#   37  keytool not found in PATH

MODE=""
OUT_FILE=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --mode)
            MODE="${2:-}"
            shift 2
            ;;
        --out)
            OUT_FILE="${2:-}"
            shift 2
            ;;
        *)
            echo "ERROR [USAGE]: Unknown argument: $1" >&2
            exit 2
            ;;
    esac
done

if [[ "$MODE" != "release" && "$MODE" != "debug" ]]; then
    echo "ERROR [USAGE]: --mode must be 'release' or 'debug'." >&2
    exit 2
fi

if [[ "$MODE" == "release" ]]; then
    VAR_B64="NEXORA_KEYSTORE_BASE64"
    VAR_SPASS="NEXORA_KEYSTORE_PASSWORD"
    VAR_ALIAS="NEXORA_KEY_ALIAS"
    VAR_KPASS="NEXORA_KEY_PASSWORD"
    LABEL="Release"
else
    VAR_B64="NEXORA_DEBUG_KEYSTORE_BASE64"
    VAR_SPASS="NEXORA_DEBUG_KEYSTORE_PASSWORD"
    VAR_ALIAS="NEXORA_DEBUG_KEY_ALIAS"
    VAR_KPASS="NEXORA_DEBUG_KEY_PASSWORD"
    LABEL="Persistent Debug"
fi

VAL_B64="${!VAR_B64:-}"
VAL_SPASS="${!VAR_SPASS:-}"
VAL_ALIAS="${!VAR_ALIAS:-}"
VAL_KPASS="${!VAR_KPASS:-}"

PRESENT=()
MISSING=()
[[ -n "$VAL_B64" ]] && PRESENT+=("$VAR_B64") || MISSING+=("$VAR_B64")
[[ -n "$VAL_SPASS" ]] && PRESENT+=("$VAR_SPASS") || MISSING+=("$VAR_SPASS")
[[ -n "$VAL_ALIAS" ]] && PRESENT+=("$VAR_ALIAS") || MISSING+=("$VAR_ALIAS")
[[ -n "$VAL_KPASS" ]] && PRESENT+=("$VAR_KPASS") || MISSING+=("$VAR_KPASS")

# Case 1: None configured
if [[ "${#PRESENT[@]}" -eq 0 ]]; then
    echo "STATUS [NOT_CONFIGURED]: No ${LABEL} keystore secrets configured (${MISSING[*]})."
    exit 10
fi

# Case 2: Partial configuration (never assume complete if only some secrets are set)
if [[ "${#MISSING[@]}" -gt 0 ]]; then
    echo "ERROR [MISSING_SECRET]: Incomplete ${LABEL} keystore configuration." >&2
    echo "  Configured Secret(s): ${PRESENT[*]}" >&2
    echo "  Missing Secret(s)   : ${MISSING[*]}" >&2
    exit 20
fi

# Case 3: Decode Base64 strictly without leaking contents
TMP_DIR="$(mktemp -d)"
TMP_KS="${TMP_DIR}/check.keystore"
TMP_P12="${TMP_DIR}/check.p12"
cleanup() {
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

set +e
python3 - "$VAR_B64" "$TMP_KS" <<'PY'
import base64, binascii, os, re, sys

var_name, dest = sys.argv[1], sys.argv[2]
raw = os.environ.get(var_name, "")
cleaned = re.sub(r"\s+", "", raw)
if not cleaned:
    sys.exit(30)
try:
    data = base64.b64decode(cleaned, validate=True)
except (binascii.Error, ValueError):
    sys.exit(30)
if len(data) < 32:
    sys.exit(31)
# Recognize standard Java keystore magic headers: JKS (FEEDFEED), JCEKS (CECECECE), or PKCS12 (ASN.1 SEQUENCE 0x30)
head4 = data[:4]
if head4 not in (b"\xfe\xed\xfe\xed", b"\xce\xce\xce\xce") and data[0] != 0x30:
    sys.exit(31)
with open(dest, "wb") as f:
    f.write(data)
PY
PY_RC=$?
set -e

if [[ "$PY_RC" -ne 0 ]]; then
    if [[ "$PY_RC" -eq 30 ]]; then
        echo "ERROR [INVALID_BASE64]: ${VAR_B64} is not valid Base64 data." >&2
        exit 30
    fi
    echo "ERROR [INVALID_KEYSTORE]: Decoded ${VAR_B64} is empty, truncated, or not a valid JKS/JCEKS/PKCS12 keystore." >&2
    exit 31
fi

if ! command -v keytool >/dev/null 2>&1; then
    echo "ERROR [KEYTOOL_MISSING]: keytool is not available in PATH (JDK 17 required)." >&2
    exit 37
fi

# Case 4: Validate keystore format, store password, alias, and PrivateKeyEntry
set +e
LIST_OUT="$(keytool -list -v -keystore "$TMP_KS" -storepass:env "$VAR_SPASS" -alias "$VAL_ALIAS" 2>&1)"
LIST_RC=$?
set -e

if [[ "$LIST_RC" -ne 0 ]]; then
    # Scrub any accidental echo of secret values from keytool stderr before printing
    LOWER_OUT="$(printf '%s' "$LIST_OUT" | tr '[:upper:]' '[:lower:]')"
    if [[ "$LOWER_OUT" == *"does not exist"* ]]; then
        echo "ERROR [INVALID_ALIAS]: Configured ${VAR_ALIAS} does not exist in the ${LABEL} keystore." >&2
        exit 33
    elif [[ "$LOWER_OUT" == *"password was incorrect"* || "$LOWER_OUT" == *"tag mismatch"* || "$LOWER_OUT" == *"keystore was tampered with"* ]]; then
        echo "ERROR [WRONG_KEYSTORE_PASSWORD]: Incorrect ${VAR_SPASS} (or keystore integrity check failed) for ${LABEL} keystore." >&2
        exit 32
    elif [[ "$LOWER_OUT" == *"invalid keystore format"* || "$LOWER_OUT" == *"unrecognized keystore format"* || "$LOWER_OUT" == *"derinputstream"* || "$LOWER_OUT" == *"not a valid"* ]]; then
        echo "ERROR [INVALID_KEYSTORE]: ${LABEL} keystore file has an invalid or corrupted keystore format." >&2
        exit 31
    else
        echo "ERROR [KEYTOOL_ERROR]: ${LABEL} keystore validation failed (exit=${LIST_RC}). Verify format, password, and alias." >&2
        exit 36
    fi
fi

if ! printf '%s\n' "$LIST_OUT" | grep -q "PrivateKeyEntry"; then
    echo "ERROR [MISSING_PRIVATE_KEY_ENTRY]: Alias in ${LABEL} keystore exists, but is not a PrivateKeyEntry." >&2
    exit 34
fi

# Case 5: Validate private key password by exporting into a temporary PKCS12 (never modifies source keystore)
set +e
keytool -importkeystore -noprompt \
    -srckeystore "$TMP_KS" \
    -srcstorepass:env "$VAR_SPASS" \
    -srcalias "$VAL_ALIAS" \
    -srckeypass:env "$VAR_KPASS" \
    -destkeystore "$TMP_P12" \
    -deststoretype PKCS12 \
    -deststorepass:env "$VAR_KPASS" \
    -destkeypass:env "$VAR_KPASS" >/dev/null 2>&1
IMP_RC=$?
set -e

if [[ "$IMP_RC" -ne 0 ]]; then
    echo "ERROR [INVALID_KEY_PASSWORD]: Incorrect ${VAR_KPASS} for the configured ${LABEL} alias." >&2
    exit 35
fi

if [[ -n "$OUT_FILE" ]]; then
    mkdir -p "$(dirname "$OUT_FILE")"
    cp "$TMP_KS" "$OUT_FILE"
    chmod 600 "$OUT_FILE"
fi

echo "STATUS [VALID]: ${LABEL} keystore validated (Base64, format, store password, alias, PrivateKeyEntry, key password OK)."
exit 0
