import wasmModule from "./apk-verifier.wasm";
import "./wasm_exec.js";

type ApkVerificationResult = {
  verified: boolean;
  signatureSchemeId?: number;
  signerFingerprintsSha256?: string[];
  signerLineageSha256?: string[];
  proofOfRotationVerified?: boolean;
  error?: string;
};

type GoRuntime = {
  importObject: WebAssembly.Imports;
  run(instance: WebAssembly.Instance): Promise<void>;
};

type RuntimeState = {
  instance: WebAssembly.Instance;
  startupMs: number;
};

type BoundedBody =
  | { bytes: Uint8Array; error?: never }
  | { bytes?: never; error: "empty_apk" | "apk_too_large" | "invalid_content_length" | "body_read_failed" };

declare global {
  var Go: new () => GoRuntime;
  var GlobeApkVerifier: {
    verify(bytes: Uint8Array): ApkVerificationResult;
  } | undefined;
  var __GlobeApkVerifierReady: (() => void) | undefined;
}

const MAX_APK_BYTES = 32 * 1024 * 1024;
let runtimeFailure: string | null = null;
let runtimePromise: Promise<RuntimeState> | undefined;

function getRuntime(): Promise<RuntimeState> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      // Cloudflare Workers disallow async I/O, timers and random generation in
      // global scope. Initialize Go/Wasm lazily from the request handler.
      const startedAt = performance.now();
      let resolveReady!: () => void;
      let rejectReady!: (error: unknown) => void;
      let readyTimer: ReturnType<typeof setTimeout> | undefined;
      const goReady = new Promise<void>((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      globalThis.__GlobeApkVerifierReady = resolveReady;

      try {
        const go = new globalThis.Go();
        const instance = await WebAssembly.instantiate(wasmModule, go.importObject);
        void go.run(instance).catch((error: unknown) => {
          runtimeFailure = error instanceof Error ? error.message : String(error);
          rejectReady(error);
        });
        const readyTimeout = new Promise<never>((_resolve, reject) => {
          readyTimer = setTimeout(() => reject(new Error("Go/Wasm readiness handshake timed out")), 5000);
        });
        await Promise.race([goReady, readyTimeout]);
        if (readyTimer !== undefined) clearTimeout(readyTimer);
        if (!globalThis.GlobeApkVerifier) {
          throw new Error("Go/Wasm APK verifier did not publish its API after readiness");
        }
        return {
          instance,
          startupMs: performance.now() - startedAt,
        };
      } finally {
        globalThis.__GlobeApkVerifierReady = undefined;
      }
    })();
  }
  return runtimePromise;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * Read the request incrementally and enforce the byte ceiling before accepting
 * any chunk that would cross it. In particular, do not trust Content-Length:
 * streaming/chunked requests may omit it. A single bounded destination buffer
 * avoids retaining a list of chunks and then allocating a second full copy.
 */
async function readBoundedBody(request: Request): Promise<BoundedBody> {
  const header = request.headers.get("content-length");
  let declaredLength: number | undefined;
  if (header !== null) {
    if (!/^(0|[1-9][0-9]*)$/.test(header)) return { error: "invalid_content_length" };
    declaredLength = Number(header);
    if (!Number.isSafeInteger(declaredLength)) return { error: "invalid_content_length" };
    if (declaredLength > MAX_APK_BYTES) return { error: "apk_too_large" };
  }

  if (!request.body) return { error: "empty_apk" };

  const capacity = declaredLength ?? MAX_APK_BYTES;
  const storage = new Uint8Array(capacity);
  const reader = request.body.getReader();
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (value.byteLength > MAX_APK_BYTES - total || value.byteLength > capacity - total) {
        try { await reader.cancel("APK exceeds configured byte limit"); } catch { /* best effort */ }
        return { error: "apk_too_large" };
      }
      storage.set(value, total);
      total += value.byteLength;
    }
  } catch {
    try { await reader.cancel("APK request body could not be read"); } catch { /* best effort */ }
    return { error: "body_read_failed" };
  } finally {
    reader.releaseLock();
  }

  if (total === 0) return { error: "empty_apk" };
  if (declaredLength !== undefined && total !== declaredLength) {
    return { error: "body_read_failed" };
  }
  return { bytes: storage.subarray(0, total) };
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      try {
        const ready = await getRuntime();
        const memory = (ready.instance.exports as Record<string, unknown>).mem;
        const wasmMemoryBytes = memory instanceof WebAssembly.Memory
          ? memory.buffer.byteLength
          : null;
        return json({
          ready: true,
          startupMs: ready.startupMs,
          wasmMemoryBytes,
          runtimeFailure,
        });
      } catch (error) {
        return json({ ready: false, error: error instanceof Error ? error.message : String(error), runtimeFailure }, 503);
      }
    }

    if (url.pathname !== "/verify" || request.method !== "POST") {
      return json({ error: "not_found" }, 404);
    }

    const body = await readBoundedBody(request);
    if (!body.bytes) {
      const status = body.error === "apk_too_large" ? 413
        : body.error === "invalid_content_length" || body.error === "body_read_failed" ? 400
        : 413;
      return json({
        error: body.error,
        ...(body.error === "apk_too_large" ? { maxBytes: MAX_APK_BYTES } : {}),
      }, status);
    }

    let ready: RuntimeState;
    try {
      ready = await getRuntime();
    } catch (error) {
      return json({ error: "verifier_runtime_failed", detail: error instanceof Error ? error.message : String(error) }, 503);
    }
    if (runtimeFailure || !globalThis.GlobeApkVerifier) {
      return json({ error: "verifier_runtime_failed", detail: runtimeFailure ?? "verifier API unavailable" }, 503);
    }

    const startedAt = performance.now();
    const result = globalThis.GlobeApkVerifier.verify(body.bytes);
    const verifyMs = performance.now() - startedAt;
    const memory = (ready.instance.exports as Record<string, unknown>).mem;
    const wasmMemoryBytes = memory instanceof WebAssembly.Memory ? memory.buffer.byteLength : null;

    return json({
      result,
      inputBytes: body.bytes.byteLength,
      verifyMs,
      startupMs: ready.startupMs,
      wasmMemoryBytes,
    }, result.verified ? 200 : 422);
  },
};
