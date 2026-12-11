#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

APKVERIFIER_COMMIT="d0e1a791cd5ab5b84eb6f271d59ac3b2a9771071"
APK_SIG_REF="android14-s1-release"

git clone --filter=blob:none https://github.com/avast/apkverifier.git "$TMP/apkverifier"
git -C "$TMP/apkverifier" checkout --detach "$APKVERIFIER_COMMIT"

python3 - "$TMP/apkverifier/signingblock/schemev3.go" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
bug = "if parsedMaxSdkVersion != parsedMaxSdkVersion {"
fixed = "if parsedMaxSdkVersion != signedMaxSdkVersion {"
if source.count(bug) != 1:
    raise SystemExit("Pinned apkverifier source changed; refusing an ambiguous patch")
path.write_text(source.replace(bug, fixed, 1))
PY

# The upstream legacy file name is not selected as a Linux source file by current Go.
# Copy it to a neutral filename while retaining its explicit legacy platform build tag.
cp "$TMP/apkverifier/internal/x509andr/root_unix.go" "$TMP/apkverifier/internal/x509andr/root_posix.go"

git clone --depth=1 --branch "$APK_SIG_REF" https://android.googlesource.com/platform/tools/apksig "$TMP/apksig"
echo "Android apksig fixture source: $(git -C "$TMP/apksig" rev-parse HEAD)"
(
  cd "$TMP/apkverifier"
  APKSIG_PATH="$TMP/apksig" go test -race -parallel 8 ./...
)

(
  cd "$ROOT"
  go mod edit -replace="github.com/avast/apkverifier=$TMP/apkverifier"
  go mod tidy
  GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$TMP/apk-verifier.wasm" ./wasm
)

WASM_EXEC="$(go env GOROOT)/lib/wasm/wasm_exec.js"
if [[ ! -f "$WASM_EXEC" ]]; then
  WASM_EXEC="$(go env GOROOT)/misc/wasm/wasm_exec.js"
fi
test -f "$WASM_EXEC"
cp "$WASM_EXEC" "$TMP/wasm_exec.js"

FIXTURE="$TMP/apksig/src/test/resources/com/android/apksig/v3-rsa-2048_2-tgt-dev-release.apk"
test -s "$FIXTURE"
WASM="$TMP/apk-verifier.wasm" WASM_EXEC="$TMP/wasm_exec.js" FIXTURE="$FIXTURE" node "$ROOT/scripts/wasm-smoke.cjs"

WASM_BYTES="$(wc -c < "$TMP/apk-verifier.wasm")"
RUNTIME_BYTES="$(wc -c < "$TMP/wasm_exec.js")"
TOTAL_BYTES="$((WASM_BYTES + RUNTIME_BYTES))"
echo "POC Wasm bytes: $WASM_BYTES"
echo "Go JS runtime bytes: $RUNTIME_BYTES"
echo "Combined raw Wasm + runtime bytes: $TOTAL_BYTES"
if (( TOTAL_BYTES >= 64 * 1024 * 1024 )); then
  echo "POC exceeds Cloudflare's 64 MiB Worker size limit" >&2
  exit 1
fi
