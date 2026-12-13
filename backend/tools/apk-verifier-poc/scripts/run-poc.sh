#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
cleanup() {
  rm -f "$ROOT/worker/src/apk-verifier.wasm" "$ROOT/worker/src/wasm_exec.js"
  rm -rf "$TMP"
}
trap cleanup EXIT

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

git clone --depth=1 --branch "$APK_SIG_REF" https://android.googlesource.com/platform/tools/apksig "$TMP/apksig"
echo "Android apksig fixture source: $(git -C "$TMP/apksig" rev-parse HEAD)"
(
  cd "$TMP/apkverifier"
  APKSIG_PATH="$TMP/apksig" go test -race -parallel 8 ./...
)

# The vendored x509 package has platform roots only for native targets. APK
# signature verification does not use OS trust roots; mirror upstream's Unix
# systemVerify behavior and return an empty pool for the isolated js/wasm build.
cat > "$TMP/apkverifier/internal/x509andr/root_js_wasm.go" <<'GO'
//go:build js && wasm

package x509andr

func (c *Certificate) systemVerify(opts *VerifyOptions) (chains [][]*Certificate, err error) {
	return nil, nil
}

func loadSystemRoots() (*CertPool, error) {
	return NewCertPool(), nil
}
GO

(
  cd "$ROOT"
  go mod edit -replace="github.com/avast/apkverifier=$TMP/apkverifier"
  go mod tidy
  gofmt -w ./wasm/*.go
  go vet ./...
  go test ./...
  go test -run=^$ -fuzz=FuzzValidateAPKArchiveBounds -fuzztime=3s -parallel=2 ./wasm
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

# Generate a large, valid v1-signed JAR/APK-shaped ZIP to exercise bounded
# streaming reads through the actual local Cloudflare workerd runtime.
mkdir -p "$TMP/large-apk"
unzip -p "$FIXTURE" AndroidManifest.xml > "$TMP/large-apk/AndroidManifest.xml"
test -s "$TMP/large-apk/AndroidManifest.xml"
dd if=/dev/zero of="$TMP/large-apk/payload.bin" bs=1M count=16 status=none
jar --create --file "$TMP/large-unsigned.apk" --no-compress -C "$TMP/large-apk" .
keytool -genkeypair -alias globe-poc -keyalg RSA -keysize 2048 \
  -keystore "$TMP/globe-poc.p12" -storetype PKCS12 \
  -storepass changeit -keypass changeit -dname "CN=Globe Play APK Verifier POC" \
  -validity 3650 -noprompt
jarsigner -keystore "$TMP/globe-poc.p12" -storetype PKCS12 \
  -storepass changeit -keypass changeit -digestalg SHA-256 \
  -sigalg SHA256withRSA -signedjar "$TMP/large-v1.apk" \
  "$TMP/large-unsigned.apk" globe-poc

# Generate a near-limit APK (28 MiB payload plus ZIP/signature metadata) to
# exercise the existing 32 MiB streaming intake ceiling without exceeding it.
mkdir -p "$TMP/near-limit-apk"
unzip -p "$FIXTURE" AndroidManifest.xml > "$TMP/near-limit-apk/AndroidManifest.xml"
dd if=/dev/zero of="$TMP/near-limit-apk/payload.bin" bs=1M count=28 status=none
jar --create --file "$TMP/near-limit-unsigned.apk" --no-compress -C "$TMP/near-limit-apk" .
jarsigner -keystore "$TMP/globe-poc.p12" -storetype PKCS12 \
  -storepass changeit -keypass changeit -digestalg SHA-256 \
  -sigalg SHA256withRSA -signedjar "$TMP/near-limit-v1.apk" \
  "$TMP/near-limit-unsigned.apk" globe-poc

# Exercise real compressed expansion at the per-entry POC ceiling, then a
# multi-entry archive whose actual expanded total exceeds the total ceiling.
mkdir -p "$TMP/compressed-single" "$TMP/compressed-total"
unzip -p "$FIXTURE" AndroidManifest.xml > "$TMP/compressed-single/AndroidManifest.xml"
cp "$TMP/compressed-single/AndroidManifest.xml" "$TMP/compressed-total/AndroidManifest.xml"
dd if=/dev/zero of="$TMP/compressed-single/payload.bin" bs=1M count=64 status=none
cp "$TMP/compressed-single/payload.bin" "$TMP/compressed-total/first.bin"
cp "$TMP/compressed-single/payload.bin" "$TMP/compressed-total/second.bin"
jar --create --file "$TMP/compressed-64m-unsigned.apk" -C "$TMP/compressed-single" .
jarsigner -keystore "$TMP/globe-poc.p12" -storetype PKCS12 \
  -storepass changeit -keypass changeit -digestalg SHA-256 \
  -sigalg SHA256withRSA -signedjar "$TMP/compressed-64m-v1.apk" \
  "$TMP/compressed-64m-unsigned.apk" globe-poc
jar --create --file "$TMP/compressed-total-unsigned.apk" -C "$TMP/compressed-total" .
jarsigner -keystore "$TMP/globe-poc.p12" -storetype PKCS12 \
  -storepass changeit -keypass changeit -digestalg SHA-256 \
  -sigalg SHA256withRSA -signedjar "$TMP/compressed-total-v1.apk" \
  "$TMP/compressed-total-unsigned.apk" globe-poc

# Build metadata-only ZIP abuse fixtures. Their tiny actual payloads avoid
# allocating the declared expanded sizes while exercising preflight limits.
python3 - "$TMP/expanded-size-over-limit.zip" "$TMP/entry-count-over-limit.zip" "$TMP/zip64-large-v1.apk" "$TMP/zip64-entry-count-over-limit.zip" "$TMP/large-v1.apk" "$TMP/zip64-bad-offset.zip" "$TMP/zip64-multi-disk.zip" <<'PY'
from pathlib import Path
import struct
import sys
import zipfile

expanded_path = Path(sys.argv[1])
with zipfile.ZipFile(expanded_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    archive.writestr("payload.bin", b"A" * 1024)
expanded = bytearray(expanded_path.read_bytes())
central = expanded.rfind(b"PK\x01\x02")
if central < 0:
    raise SystemExit("Could not locate ZIP central directory fixture")
struct.pack_into("<I", expanded, central + 24, 128 * 1024 * 1024 + 1)
expanded_path.write_bytes(expanded)

entries_path = Path(sys.argv[2])
with zipfile.ZipFile(entries_path, "w", compression=zipfile.ZIP_STORED) as archive:
    for index in range(10_001):
        archive.writestr(f"entry-{index:05d}.bin", b"x")

def convert_to_zip64(
    source: Path,
    destination: Path,
    *,
    locator_offset=None,
    entries_on_disk_override=None,
    total_entries_override=None,
) -> None:
    data = bytearray(source.read_bytes())
    eocd = data.rfind(b"PK\x05\x06")
    if eocd < 0 or eocd + 22 > len(data):
        raise SystemExit(f"Could not locate classic ZIP end record in {source}")
    entries_on_disk = struct.unpack_from("<H", data, eocd + 8)[0]
    total_entries = struct.unpack_from("<H", data, eocd + 10)[0]
    central_size = struct.unpack_from("<I", data, eocd + 12)[0]
    central_offset = struct.unpack_from("<I", data, eocd + 16)[0]
    if entries_on_disk_override is not None:
        entries_on_disk = entries_on_disk_override
    if total_entries_override is not None:
        total_entries = total_entries_override
    zip64_record = struct.pack(
        "<IQHHIIQQQQ",
        0x06064B50, 44, 45, 45, 0, 0,
        entries_on_disk, total_entries, central_size, central_offset,
    )
    locator = struct.pack(
        "<IIQI", 0x07064B50, 0,
        eocd if locator_offset is None else locator_offset, 1,
    )
    data = data[:eocd] + zip64_record + locator + data[eocd:]
    zip64_eocd = eocd + len(zip64_record) + len(locator)
    struct.pack_into(
        "<HHHHII",
        data,
        zip64_eocd + 4,
        0, 0, 0xFFFF, 0xFFFF, 0xFFFFFFFF, 0xFFFFFFFF,
    )
    destination.write_bytes(data)

convert_to_zip64(Path(sys.argv[5]), Path(sys.argv[3]))
convert_to_zip64(entries_path, Path(sys.argv[4]))
convert_to_zip64(
    Path(sys.argv[5]), Path(sys.argv[6]),
    locator_offset=0xFFFFFFFFFFFFFFFF,
)
convert_to_zip64(
    Path(sys.argv[5]), Path(sys.argv[7]),
    entries_on_disk_override=1,
    total_entries_override=2,
)
PY

# Compare Go's central-directory preflight decisions with the independent JDK
# ZipFile implementation over classic, ZIP64, compressed and abuse fixtures.
mkdir -p "$TMP/java-zip-audit"
javac -d "$TMP/java-zip-audit" "$ROOT/scripts/ZipDirectoryAudit.java"
JAVA_AUDIT=(java -cp "$TMP/java-zip-audit" ZipDirectoryAudit)
MAX_ENTRIES=10000
MAX_ENTRY_EXPANDED=$((64 * 1024 * 1024))
MAX_TOTAL_EXPANDED=$((128 * 1024 * 1024))
"${JAVA_AUDIT[@]}" "$TMP/large-v1.apk" "$MAX_ENTRIES" "$MAX_ENTRY_EXPANDED" "$MAX_TOTAL_EXPANDED"
"${JAVA_AUDIT[@]}" "$TMP/zip64-large-v1.apk" "$MAX_ENTRIES" "$MAX_ENTRY_EXPANDED" "$MAX_TOTAL_EXPANDED"
"${JAVA_AUDIT[@]}" "$TMP/compressed-64m-v1.apk" "$MAX_ENTRIES" "$MAX_ENTRY_EXPANDED" "$MAX_TOTAL_EXPANDED"
expect_java_reject() {
  local archive="$1"
  local label="$2"
  if "${JAVA_AUDIT[@]}" "$archive" "$MAX_ENTRIES" "$MAX_ENTRY_EXPANDED" "$MAX_TOTAL_EXPANDED" >/dev/null 2>&1; then
    echo "JDK ZipFile unexpectedly accepted $label" >&2
    exit 1
  fi
  echo "JDK ZipFile rejected $label as expected"
}
expect_java_reject "$TMP/expanded-size-over-limit.zip" "declared per-entry expansion over limit"
expect_java_reject "$TMP/entry-count-over-limit.zip" "classic ZIP entry count over limit"
expect_java_reject "$TMP/zip64-entry-count-over-limit.zip" "ZIP64 entry count over limit"
expect_java_reject "$TMP/compressed-total-v1.apk" "actual expanded total over limit"
expect_java_reject "$TMP/zip64-bad-offset.zip" "ZIP64 locator with invalid offset"
if ! "${JAVA_AUDIT[@]}" "$TMP/zip64-multi-disk.zip" "$MAX_ENTRIES" "$MAX_ENTRY_EXPANDED" "$MAX_TOTAL_EXPANDED"; then
  echo "JDK ZipFile multi-disk behavior changed; review the recorded parser differential" >&2
  exit 1
fi
echo "Known parser differential: JDK ZipFile accepts the multi-disk ZIP64 fixture; Go POC preflight must reject it"

WORKER_DIR="$ROOT/worker"
BACKEND_ROOT="$(cd "$ROOT/../.." && pwd)"
mkdir -p "$WORKER_DIR/src"
cp "$TMP/apk-verifier.wasm" "$WORKER_DIR/src/apk-verifier.wasm"
cp "$TMP/wasm_exec.js" "$WORKER_DIR/src/wasm_exec.js"

(
  cd "$BACKEND_ROOT"
  npx --no-install wrangler deploy --dry-run \
    --outdir "$TMP/workerd-bundle" \
    --config "$WORKER_DIR/wrangler.jsonc"
)
BUNDLE_BYTES="$(find "$TMP/workerd-bundle" -type f -printf '%s\n' | awk '{ total += $1 } END { print total + 0 }')"
echo "Complete local POC Worker bundle bytes: $BUNDLE_BYTES"
if (( BUNDLE_BYTES >= 64 * 1024 * 1024 )); then
  echo "POC Worker bundle exceeds Cloudflare's 64 MiB size limit" >&2
  exit 1
fi

BACKEND_ROOT="$BACKEND_ROOT" \
WRANGLER_CONFIG="$WORKER_DIR/wrangler.jsonc" \
SMALL_FIXTURE="$FIXTURE" LARGE_FIXTURE="$TMP/large-v1.apk" \
NEAR_LIMIT_FIXTURE="$TMP/near-limit-v1.apk" \
COMPRESSED_FIXTURE="$TMP/compressed-64m-v1.apk" \
EXPANDED_TOTAL_FIXTURE="$TMP/compressed-total-v1.apk" \
ZIP64_FIXTURE="$TMP/zip64-large-v1.apk" \
ZIP_BOMB_FIXTURE="$TMP/expanded-size-over-limit.zip" \
ENTRY_COUNT_FIXTURE="$TMP/entry-count-over-limit.zip" \
ZIP64_ENTRY_COUNT_FIXTURE="$TMP/zip64-entry-count-over-limit.zip" \
ZIP64_BAD_OFFSET_FIXTURE="$TMP/zip64-bad-offset.zip" \
ZIP64_MULTI_DISK_FIXTURE="$TMP/zip64-multi-disk.zip" \
node "$ROOT/scripts/workerd-smoke.cjs"

WASM_BYTES="$(wc -c < "$TMP/apk-verifier.wasm")"
RUNTIME_BYTES="$(wc -c < "$TMP/wasm_exec.js")"
TOTAL_BYTES="$((WASM_BYTES + RUNTIME_BYTES))"
echo "POC Wasm bytes: $WASM_BYTES"
echo "Go JS runtime bytes: $RUNTIME_BYTES"
echo "Combined raw Wasm + runtime bytes: $TOTAL_BYTES"
