const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn } = require("node:child_process");

const backendRoot = process.env.BACKEND_ROOT;
const configPath = process.env.WRANGLER_CONFIG;
const smallFixture = fs.readFileSync(process.env.SMALL_FIXTURE);
const largeFixture = fs.readFileSync(process.env.LARGE_FIXTURE);
const baseUrl = "http://127.0.0.1:8787";
const MAX_APK_BYTES = 32 * 1024 * 1024;

const child = spawn("npx", [
  "--no-install",
  "wrangler",
  "dev",
  "--local",
  "--ip",
  "127.0.0.1",
  "--port",
  "8787",
  "--config",
  configPath,
], {
  cwd: backendRoot,
  env: process.env,
  detached: true,
  stdio: ["ignore", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
let lastHealth = "not attempted";
child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForWorker() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error("wrangler dev exited before becoming ready:\nstdout:\n" + stdout + "\nstderr:\n" + stderr);
    }
    try {
      const response = await fetch(baseUrl + "/health", { signal: AbortSignal.timeout(1000) });
      const responseText = await response.text();
      lastHealth = response.status + " " + responseText;
      if (response.ok) return JSON.parse(responseText);
    } catch {
      // The local workerd listener is not ready yet.
    }
    await delay(250);
  }
  throw new Error("Timed out waiting for local workerd. Last health response: " + lastHealth + "\nstdout:\n" + stdout + "\nstderr:\n" + stderr);
}

async function verify(bytes) {
  const response = await fetch(baseUrl + "/verify", {
    method: "POST",
    headers: { "Content-Type": "application/vnd.android.package-archive" },
    body: bytes,
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.result.verified, true, JSON.stringify(body));
  return body;
}

async function rejectMalformed(bytes, label) {
  const response = await fetch(baseUrl + "/verify", {
    method: "POST",
    headers: { "Content-Type": "application/vnd.android.package-archive" },
    body: bytes,
  });
  const body = await response.json();
  assert.equal(response.status, 422, label + ": " + JSON.stringify(body));
  assert.equal(body.result?.verified, false, label + ": " + JSON.stringify(body));
  return { status: response.status, error: body.result?.error ?? body.error ?? "rejected" };
}

async function rejectOversized() {
  // Content-Length is known for Buffer, so the Worker must reject before
  // request.arrayBuffer() allocates/reads the body.
  const oversized = Buffer.alloc(MAX_APK_BYTES + 1);
  const response = await fetch(baseUrl + "/verify", {
    method: "POST",
    headers: { "Content-Type": "application/vnd.android.package-archive" },
    body: oversized,
  });
  const body = await response.json();
  assert.equal(response.status, 413, JSON.stringify(body));
  assert.equal(body.error, "apk_too_large", JSON.stringify(body));
  assert.equal(body.maxBytes, MAX_APK_BYTES, JSON.stringify(body));
  return { status: response.status, requestBytes: oversized.byteLength };
}

async function rejectChunkedOversized() {
  // A ReadableStream body is sent without Content-Length by Node fetch. The
  // Worker must stop reading as soon as cumulative bytes cross the ceiling.
  const chunkSize = 16 * 1024 * 1024;
  let pulls = 0;
  const source = new ReadableStream({
    pull(controller) {
      pulls += 1;
      controller.enqueue(new Uint8Array(chunkSize + (pulls === 2 ? 2 : 0)));
      if (pulls >= 3) controller.close();
    },
  });
  const response = await fetch(baseUrl + "/verify", {
    method: "POST",
    headers: { "Content-Type": "application/vnd.android.package-archive" },
    body: source,
    duplex: "half",
  });
  const body = await response.json();
  assert.equal(response.status, 413, JSON.stringify(body));
  assert.equal(body.error, "apk_too_large", JSON.stringify(body));
  assert.equal(body.maxBytes, MAX_APK_BYTES, JSON.stringify(body));
  return { status: response.status, contentLength: "absent", sourcePulls: pulls };
}

async function stopWorker() {
  if (child.pid && child.exitCode === null) {
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    await delay(750);
    if (child.exitCode === null) {
      try { process.kill(-child.pid, "SIGKILL"); } catch {}
    }
  }
}

async function main() {
  try {
    const health = await waitForWorker();
    assert.equal(health.ready, true, JSON.stringify(health));

    const malformed = await Promise.all([
      rejectMalformed(Buffer.from([0x50, 0x4b, 0x03, 0x04]), "truncated local ZIP header"),
      rejectMalformed(Buffer.from("not-an-apk-or-zip"), "non-ZIP input"),
    ]);
    const oversized = await rejectOversized();
    const chunkedOversized = await rejectChunkedOversized();

    const [smallA, smallB] = await Promise.all([verify(smallFixture), verify(smallFixture)]);
    assert.equal(smallA.result.signatureSchemeId, 3, JSON.stringify(smallA));
    assert.equal(smallB.result.signatureSchemeId, 3, JSON.stringify(smallB));
    assert.equal(smallA.result.signerLineageSha256.length, 2, JSON.stringify(smallA));

    const large = await verify(largeFixture);
    assert.equal(large.result.signatureSchemeId, 1, JSON.stringify(large));
    assert.ok(large.inputBytes >= 16 * 1024 * 1024, JSON.stringify(large));
    assert.ok(large.inputBytes <= MAX_APK_BYTES, JSON.stringify(large));
    assert.ok(large.wasmMemoryBytes > 0 && large.wasmMemoryBytes < 128 * 1024 * 1024, JSON.stringify(large));

    process.stdout.write(JSON.stringify({
      workerd: "passed",
      startupMs: health.startupMs,
      initialWasmMemoryBytes: health.wasmMemoryBytes,
      malformedInputs: malformed,
      oversizedInput: oversized,
      chunkedOversizedInput: chunkedOversized,
      smallV3VerifyMs: [smallA.verifyMs, smallB.verifyMs],
      largeV1: {
        inputBytes: large.inputBytes,
        verifyMs: large.verifyMs,
        wasmMemoryBytes: large.wasmMemoryBytes,
      },
      concurrency: 2,
      note: "wasmMemoryBytes measures Wasm linear memory only, not total isolate memory; these checks are not a ZIP-bomb or hosted-resource-limit proof",
    }, null, 2) + "\n");
  } finally {
    await stopWorker();
  }
}

main().catch((error) => {
  process.stderr.write(String(error.stack || error) + "\n");
  process.exitCode = 1;
});
