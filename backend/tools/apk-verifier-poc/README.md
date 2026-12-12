# Isolated APK verifier Wasm POC

**Status: experiment only. Not part of the backend Worker bundle.**

This POC evaluates the pinned Avast apkverifier Go implementation in isolation. It does not change the production scanner, artifact lifecycle, schema, Worker bindings, secrets, R2 or deployment configuration.

## Candidate and source

- Upstream commit: `d0e1a791cd5ab5b84eb6f271d59ac3b2a9771071`.
- Supports APK signature schemes v1/v2/v3/v3.1 and v3 proof-of-rotation lineage.
- Uses `VerifyReader(io.ReadSeeker, ...)` with a JS `Uint8Array`-backed reader that copies only requested slices.
- Uses Android's apksig test resource corpus as an independent conformance fixture set.
- Applies one exact, fail-closed v3 max-SDK source correction in a temporary CI checkout; the patch refuses to continue unless the vulnerable expression occurs exactly once.
- The temporary js/wasm build supplies only the vendored x509 package's platform root hooks. It mirrors Avast's native Unix `systemVerify` behavior and does not perform OS CA-chain validation. APK signature and signer-lineage checks remain separate.

## Run

From this directory:

    bash scripts/run-poc.sh

The script runs upstream verifier tests against Android apksig fixtures, builds Go js/wasm, smoke-tests a v3 rotation APK from Node, creates a generated 16 MiB v1-signed APK fixture, builds a local Worker bundle with Wrangler, and starts Wrangler's local workerd runtime bound to 127.0.0.1.

The local workerd harness verifies two overlapping client requests for the v3 fixture, a large v1 fixture, and malformed/oversized request cases. Request bodies are read as a stream and capped at 32 MiB even when the client omits Content-Length:
- Empty body and malformed/truncated APK/ZIP inputs must be rejected.
- Requests larger than the 32 MiB intake limit, including chunked requests without Content-Length, must be rejected with 413.
- A valid v3 fixture must still verify after malformed requests.
- The generated 16 MiB v1-signed sample exercises bounded input reads.

The Worker performs synchronous verification within one isolate. Overlapping client requests do not prove parallel CPU execution, sustained concurrency safety or throughput.

## Measurements and limits

The harness records startup time, verification duration, request size, Wasm linear-memory allocation and complete local Wrangler dry-run bundle size. Wasm linear memory excludes JavaScript heap, request buffers and runtime overhead. Local workerd timings are not hosted Cloudflare CPU/SLO measurements.

This POC does not yet establish:
- Total isolate peak memory or worst-case CPU on hosted Cloudflare.
- Decompression-bomb or archive-wide expanded-size ceilings.
- Sustained concurrency, fairness or throughput under load.
- Robust handling of every malformed ZIP/APK structure.
- APK Signature Scheme v4 or `.idsig` validation.
- Legal approval for shipped/linked use.

The upstream verifier and transitive apkparser use LGPL-3.0. Legal review is required before any shipped/linked use. Do not add this dependency to the backend runtime until legal approval and separate architecture review.

No POC result may be written into marketplace scan records or treated as production signer-verification evidence. A passing POC is a candidate-selection milestone only, not approval for integration, deployment or APK release.
