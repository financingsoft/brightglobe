# Isolated APK verifier Wasm POC

**Status: experiment only. Not part of the backend Worker bundle.**

This POC evaluates the pinned Avast apkverifier Go implementation in isolation. It does not change the production scanner, artifact lifecycle, schema, Worker bindings, secrets, R2 or deployment configuration.

## Why this candidate

- Upstream commit: d0e1a791cd5ab5b84eb6f271d59ac3b2a9771071.
- Supports APK signature schemes v1/v2/v3/v3.1 and v3 proof-of-rotation lineage.
- Exposes VerifyReader(io.ReadSeeker, ...), allowing a JS Uint8Array-backed reader to copy only requested read slices into Go memory instead of duplicating the complete APK buffer.
- Uses Android's apksig test resource corpus as an independent conformance fixture set.
- The v3 source currently contains a max-SDK comparison typo. The POC applies one exact, fail-closed source patch and refuses to continue if the pinned source no longer contains exactly one occurrence.

## Run

From this directory:

    bash scripts/run-poc.sh

The script clones the pinned verifier source, applies the single-line regression fix, clones the upstream Android android14-s1-release apksig fixture branch, runs the upstream Go test suite, builds the POC as js/wasm, and invokes the verifier from Node using Go's matching wasm_exec.js runtime. It checks a known v3 rotation fixture and asserts that the returned lineage terminates at a verified current signer.

## Safety and acceptance limits

- Input is capped at 32 MiB, matching the current scanner intake limit.
- The JS reader retains the original Uint8Array and copies only requested slices into Go memory; this is not yet a proof of peak-memory behavior under concurrent Worker invocations.
- Node smoke coverage is not Cloudflare workerd runtime acceptance.
- The current build-size check covers the Wasm binary plus Go JS runtime, not the complete production Worker bundle.
- The POC does not yet prove Cloudflare CPU duration, isolate peak memory, concurrency safety, malformed ZIP resource ceilings or complete security acceptance.
- The upstream verifier and transitive apkparser use LGPL-3.0. Legal review is required before any shipped/linked use. Do not add this dependency to the backend runtime until legal approval and separate architecture review.
- APK Signature Scheme v4 remains unsupported and blocked; this POC must not claim .idsig validation.
- No POC result may be written into marketplace scan records or treated as production signerVerification evidence.

A passing POC is a candidate-selection milestone only, not approval for integration or release.

The temporary js/wasm build supplies only the vendored x509 package's platform root hooks. Its systemVerify behavior matches Avast's native Unix implementation (no OS CA-chain validation), and its empty system root pool is isolated to the POC build; it is not a replacement for APK signature or signer-lineage verification.


## Local Cloudflare workerd runtime experiment

The second-stage harness is under worker/. The CI script copies the compiled Wasm and Go runtime into that isolated fixture, generates a 16 MiB v1-signed APK-shaped ZIP using the JDK, builds the complete fixture Worker with Wrangler dry-run, then starts Wrangler's local workerd runtime bound to 127.0.0.1 only. It verifies the Android apksig v3 rotation fixture twice concurrently and verifies the large v1 sample. The harness records Worker startup time, synchronous verification duration, request bytes, Wasm linear-memory allocation and the full local bundle byte count.

This remains a local runtime test fixture, not a deployed or production Worker. The Wasm linear-memory measurement is not total isolate memory: it excludes JavaScript heap, request buffers and runtime overhead. Local workerd timings are not a Cloudflare production CPU/SLO measurement. Do not treat this as a production load test or as permission to deploy.


The follow-on local workerd harness uses Wrangler's local runtime only. It checks concurrent requests and a generated 16 MiB v1-signed sample, and records startup, verification duration, Wasm linear memory and the full dry-run bundle. It is not deployed. Wasm linear memory is only one component of isolate memory; local workerd timing is not a production Cloudflare CPU/SLO measurement.


## Malformed and oversized input smoke coverage

The local workerd smoke now sends two deliberately malformed inputs (a truncated ZIP local-file header and non-ZIP bytes) and requires a fail-closed HTTP 422 response. It also sends a 32 MiB + 1 byte request and requires the Worker to return HTTP 413 with the exact configured limit. The oversized fixture is rejected from its declared Content-Length before the Worker reads the body into an ArrayBuffer.

These are boundary/regression checks only. They do not establish decompression-bomb resistance, ZIP central-directory/entry-count ceilings, aggregate memory under concurrency, peak JavaScript-plus-Wasm isolate memory, hosted Cloudflare CPU limits or production suitability. Those gates remain open, as does LGPL-3.0 legal review. The harness remains isolated and cannot write marketplace signer evidence.
