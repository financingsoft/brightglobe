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

async function readBoundedBody(request: Request): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  let buffer = new Uint8Array(64 * 1024);
  let length = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const required = length + value.byteLength;
      if (required > MAX_APK_BYTES) {
        await reader.cancel("APK request exceeds the configured input limit");
        return null;
      }
      if (required > buffer.byteLength) {
        const capacity = Math.min(
          MAX_APK_BYTES,
          Math.max(required, buffer.byteLength * 2),
        );
        const expanded = new Uint8Array(capacity);
        expanded.set(buffer.subarray(0, length));
        buffer = expanded;
      }
      buffer.set(value, length);
      length = required;
    }
  } finally {
    reader.releaseLock();
  }

  return buffer.subarray(0, length);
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

    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader !== null) {
      if (!/^(0|[1-9][0-9]*)$/.test(contentLengthHeader)) {
        return json({ error: "invalid_content_length" }, 400);
      }
      const contentLength = Number(contentLengthHeader);
      if (!Number.isSafeInteger(contentLength)) {
        return json({ error: "invalid_content_length" }, 400);
      }
      if (contentLength > MAX_APK_BYTES) {
        return json({ error: "apk_too_large", maxBytes: MAX_APK_BYTES }, 413);
      }
    }

    // Read and cap the request before starting the Wasm runtime. This keeps
    // rejected hostile bodies from triggering verifier initialization.
    let body: Uint8Array | null;
    try {
      body = await readBoundedBody(request);
    } catch {
      return json({ error: "invalid_request_body" }, 400);
    }
    if (body === null) {
      return json({ error: "apk_too_large", maxBytes: MAX_APK_BYTES }, 413);
    }
    if (body.byteLength === 0) {
      return json({ error: "empty_apk", maxBytes: MAX_APK_BYTES }, 413);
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
    const result = globalThis.GlobeApkVerifier.verify(body);
    const verifyMs = performance.now() - startedAt;
    const memory = (ready.instance.exports as Record<string, unknown>).mem;
    const wasmMemoryBytes = memory instanceof WebAssembly.Memory ? memory.buffer.byteLength : null;

    return json({
      result,
      inputBytes: body.byteLength,
      verifyMs,
      startupMs: ready.startupMs,
      wasmMemoryBytes,
    }, result.verified ? 200 : 422);
  },
};
