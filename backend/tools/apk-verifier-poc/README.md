

## Malformed and oversized input smoke coverage

The local workerd smoke now sends two deliberately malformed inputs (a truncated ZIP local-file header and non-ZIP bytes) and requires a fail-closed HTTP 422 response. It also sends a 32 MiB + 1 byte request and requires the Worker to return HTTP 413 with the exact configured limit. The oversized fixture is rejected from its declared Content-Length before the Worker reads the body into an ArrayBuffer.

These are boundary/regression checks only. They do not establish decompression-bomb resistance, ZIP central-directory/entry-count ceilings, aggregate memory under concurrency, peak JavaScript-plus-Wasm isolate memory, hosted Cloudflare CPU limits or production suitability. Those gates remain open, as does LGPL-3.0 legal review. The harness remains isolated and cannot write marketplace signer evidence.
