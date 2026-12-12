const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn } = require("node:child_process");

const backendRoot = process.env.BACKEND_ROOT;
const configPath = process.env.WRANGLER_CONFIG;
const smallFixture = fs.readFileSync(process.env.SMALL_FIXTURE);
const largeFixture = fs.readFileSync(process.env.LARGE_FIXTURE);
const compressedFixture = fs.readFileSync(process.env.COMPRESSED_FIXTURE);
const expandedTotalFixture = fs.readFileSync(process.env.EXPANDED_TOTAL_FIXTURE);
const zip64Fixture = fs.readFileSync(process.env.ZIP64_FIXTURE);
const expandedSizeFixture = fs.readFileSync(process.env.ZIP_BOMB_FIXTURE);
const entryCountFixture = fs.readFileSync(process.env.ENTRY_COUNT_FIXTURE);
const zip64EntryCountFixture = fs.readFileSync(process.env.ZIP64_ENTRY_COUNT_FIXTURE);
const zip64BadOffsetFixture = fs.readFileSync(process.env.ZIP64_BAD_OFFSET_FIXTURE);
const zip64MultiDiskFixture = fs.readFileSync(process.env.ZIP64_MULTI_DISK_FIXTURE);
const baseUrl = "http://127.0.0.1:8787";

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

async function postApk(bytes) {
  return fetch(baseUrl + "/verify", {
    method: "POST",
    headers: { "Content-Type": "application/vnd.android.package-archive" },
    body: bytes,
  });
}

async function verify(bytes) {
  const response = await postApk(bytes);
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.result.verified, true, JSON.stringify(body));
  return body;
}

async function verifyRejected(bytes, expectedStatus, label, expectedError) {
  const response = await postApk(bytes);
  const body = await response.json();
  assert.equal(response.status, expectedStatus, label + ": " + JSON.stringify(body));
  if (expectedStatus === 422) {
    assert.equal(body.result?.verified, false, label + ": " + JSON.stringify(body));
  }
  const error = body.error ?? body.result?.error ?? null;
  if (expectedError) assert.ok(String(error).includes(expectedError), label + ": " + JSON.stringify(body));
  return { label, status: response.status, error };
}

async function verifyChunkedOversize() {
  let remainingFullChunks = 32;
  let sentFinalByte = false;
  const chunk = new Uint8Array(1024 * 1024);
  const stream = new ReadableStream({
    pull(controller) {
      if (remainingFullChunks > 0) {
        remainingFullChunks -= 1;
        controller.enqueue(chunk);
      } else if (!sentFinalByte) {
        sentFinalByte = true;
        controller.enqueue(new Uint8Array([0]));
      } else {
        controller.close();
      }
    },
  });
  const response = await fetch(baseUrl + "/verify", {
    method: "POST",
    headers: { "Content-Type": "application/vnd.android.package-archive" },
    body: stream,
    duplex: "half",
  });
  const body = await response.json();
  assert.equal(response.status, 413, "chunked-over-32-mib-input: " + JSON.stringify(body));
  return { label: "chunked-over-32-mib-input", status: response.status, error: body.error ?? null };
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

    const [smallA, smallB] = await Promise.all([verify(smallFixture), verify(smallFixture)]);
    assert.equal(smallA.result.signatureSchemeId, 3, JSON.stringify(smallA));
    assert.equal(smallB.result.signatureSchemeId, 3, JSON.stringify(smallB));
    assert.equal(smallA.result.signerLineageSha256.length, 2, JSON.stringify(smallA));

    const truncated = smallFixture.subarray(0, 128);
    const corruptedEndRecord = Buffer.from(smallFixture);
    corruptedEndRecord[corruptedEndRecord.length - 22] ^= 0xff;
    const malformedResults = [];
    malformedResults.push(await verifyRejected(Buffer.alloc(0), 413, "empty-body"));
    malformedResults.push(await verifyRejected(Buffer.alloc(4096, 0x41), 422, "non-zip-random-bytes"));
    malformedResults.push(await verifyRejected(truncated, 422, "truncated-apk"));
    malformedResults.push(await verifyRejected(corruptedEndRecord, 422, "corrupt-zip-end-record"));
    const oversized = Buffer.alloc(32 * 1024 * 1024 + 1, 0);
    const oversizedResult = await verifyRejected(oversized, 413, "over-32-mib-input");
    malformedResults.push(oversizedResult);
    malformedResults.push(await verifyChunkedOversize());
    malformedResults.push(await verifyRejected(expandedSizeFixture, 422, "declared-expanded-size-over-limit"));
    malformedResults.push(await verifyRejected(entryCountFixture, 422, "entry-count-over-limit"));

    // A sequence of malformed requests must not poison the isolate or verifier.
    const afterMalformed = await verify(smallFixture);
    assert.equal(afterMalformed.result.signatureSchemeId, 3, JSON.stringify(afterMalformed));

    const large = await verify(largeFixture);
    assert.equal(large.result.signatureSchemeId, 1, JSON.stringify(large));
    assert.ok(large.inputBytes >= 16 * 1024 * 1024, JSON.stringify(large));
    assert.ok(large.inputBytes <= 32 * 1024 * 1024, JSON.stringify(large));
    assert.ok(large.wasmMemoryBytes > 0 && large.wasmMemoryBytes < 128 * 1024 * 1024, JSON.stringify(large));

    const compressed = await verify(compressedFixture);
    assert.equal(compressed.result.signatureSchemeId, 1, JSON.stringify(compressed));
    assert.ok(compressed.inputBytes < 1024 * 1024, JSON.stringify(compressed));
    assert.ok(compressed.verifyMs < 30_000, JSON.stringify(compressed));

    const zip64 = await verify(zip64Fixture);
    assert.equal(zip64.result.signatureSchemeId, 1, JSON.stringify(zip64));
    malformedResults.push(await verifyRejected(expandedTotalFixture, 422, "actual-expanded-total-over-limit"));
    malformedResults.push(await verifyRejected(zip64EntryCountFixture, 422, "zip64-entry-count-over-limit", "entry count 10001"));
    malformedResults.push(await verifyRejected(zip64BadOffsetFixture, 422, "zip64-locator-offset-out-of-bounds"));
    malformedResults.push(await verifyRejected(zip64MultiDiskFixture, 422, "zip64-multi-disk-entry-count-mismatch"));

    process.stdout.write(JSON.stringify({
      workerd: "passed",
      startupMs: health.startupMs,
      initialWasmMemoryBytes: health.wasmMemoryBytes,
      smallV3VerifyMs: [smallA.verifyMs, smallB.verifyMs],
      largeV1: {
        inputBytes: large.inputBytes,
        verifyMs: large.verifyMs,
        wasmMemoryBytes: large.wasmMemoryBytes,
      },
      compressedV1: {
        inputBytes: compressed.inputBytes,
        verifyMs: compressed.verifyMs,
        wasmMemoryBytes: compressed.wasmMemoryBytes,
        expectedSingleEntryExpandedBytes: 64 * 1024 * 1024,
      },
      zip64V1: {
        inputBytes: zip64.inputBytes,
        verifyMs: zip64.verifyMs,
        wasmMemoryBytes: zip64.wasmMemoryBytes,
      },
      overlappingRequests: 2,
      rejectedInputs: malformedResults,
      note: "wasmMemoryBytes measures Wasm linear memory only, not total isolate memory",
    }, null, 2) + "\n");
  } finally {
    await stopWorker();
  }
}

main().catch((error) => {
  process.stderr.write(String(error.stack || error) + "\n");
  process.exitCode = 1;
});
