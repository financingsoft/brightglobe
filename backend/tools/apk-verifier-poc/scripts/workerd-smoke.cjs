const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const execFileAsync = promisify(execFile);

const backendRoot = process.env.BACKEND_ROOT;
const configPath = process.env.WRANGLER_CONFIG;
const smallFixture = fs.readFileSync(process.env.SMALL_FIXTURE);
const largeFixture = fs.readFileSync(process.env.LARGE_FIXTURE);
const nearLimitFixture = fs.readFileSync(process.env.NEAR_LIMIT_FIXTURE);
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

async function processTreeRss(rootPid) {
  const { stdout: psOutput } = await execFileAsync("ps", ["-eo", "pid=,ppid=,rss="], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
  });
  const rows = psOutput.split("\n").map((line) => {
    const [pid, ppid, rssKb] = line.trim().split(/\s+/).map(Number);
    return { pid, ppid, rssKb };
  }).filter((row) => Number.isFinite(row.pid) && Number.isFinite(row.ppid) && Number.isFinite(row.rssKb));

  const processIds = new Set([rootPid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (processIds.has(row.ppid) && !processIds.has(row.pid)) {
        processIds.add(row.pid);
        changed = true;
      }
    }
  }
  const members = rows.filter((row) => processIds.has(row.pid));
  return {
    rssBytes: members.reduce((sum, row) => sum + row.rssKb * 1024, 0),
    processCount: members.length,
  };
}

let rssSampling = false;
let rssSampler = null;
const rssPeak = { rssBytes: 0, processCount: 0, samples: 0 };

async function startRssSampler() {
  rssSampling = true;
  rssSampler = (async () => {
    while (rssSampling) {
      try {
        const sample = await processTreeRss(child.pid);
        rssPeak.rssBytes = Math.max(rssPeak.rssBytes, sample.rssBytes);
        rssPeak.processCount = Math.max(rssPeak.processCount, sample.processCount);
        rssPeak.samples += 1;
      } catch {
        // RSS sampling is best-effort; verification assertions remain authoritative.
      }
      await delay(50);
    }
  })();
}

async function stopRssSampler() {
  rssSampling = false;
  if (rssSampler) await rssSampler;
  return { ...rssPeak };
}

async function postApk(bytes) {
  return fetch(baseUrl + "/verify", {
    method: "POST",
    headers: { "Content-Type": "application/vnd.android.package-archive" },
    body: bytes,
  });
}

async function verify(bytes) {
  const startedAt = performance.now();
  const response = await postApk(bytes);
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.result.verified, true, JSON.stringify(body));
  return { ...body, clientRoundTripMs: performance.now() - startedAt };
}

async function verifyBatch(bytes, count, label) {
  const startedAt = performance.now();
  const results = await Promise.all(Array.from({ length: count }, () => verify(bytes)));
  const batchWallMs = performance.now() - startedAt;
  return {
    results,
    summary: {
      label,
      count,
      bytesPerRequest: bytes.byteLength,
      batchWallMs,
      verifyMs: results.map((result) => result.verifyMs),
      clientRoundTripMs: results.map((result) => result.clientRoundTripMs),
      maxClientRoundTripMs: Math.max(...results.map((result) => result.clientRoundTripMs)),
    },
  };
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
    await startRssSampler();

    const [smallA, smallB] = await Promise.all([verify(smallFixture), verify(smallFixture)]);
    assert.equal(smallA.result.signatureSchemeId, 3, JSON.stringify(smallA));
    assert.equal(smallB.result.signatureSchemeId, 3, JSON.stringify(smallB));
    assert.equal(smallA.result.signerLineageSha256.length, 2, JSON.stringify(smallA));

    const smallBurst = await verifyBatch(smallFixture, 8, "eight-overlapping-v3-requests");
    for (const result of smallBurst.results) {
      assert.equal(result.result.signatureSchemeId, 3, JSON.stringify(result));
      assert.equal(result.result.signerLineageSha256.length, 2, JSON.stringify(result));
    }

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

    const largeBurst = await verifyBatch(largeFixture, 2, "two-overlapping-16-mib-v1-requests");
    const large = largeBurst.results[0];
    const nearLimitBurst = await verifyBatch(nearLimitFixture, 2, "two-overlapping-near-32-mib-v1-requests");
    for (const result of nearLimitBurst.results) {
      assert.equal(result.result.signatureSchemeId, 1, JSON.stringify(result));
      assert.ok(result.inputBytes >= 28 * 1024 * 1024, JSON.stringify(result));
      assert.ok(result.inputBytes <= 32 * 1024 * 1024, JSON.stringify(result));
      assert.ok(result.wasmMemoryBytes > 0 && result.wasmMemoryBytes < 128 * 1024 * 1024, JSON.stringify(result));
    }

    for (const result of largeBurst.results) {
      assert.equal(result.result.signatureSchemeId, 1, JSON.stringify(result));
      assert.ok(result.inputBytes >= 16 * 1024 * 1024, JSON.stringify(result));
      assert.ok(result.inputBytes <= 32 * 1024 * 1024, JSON.stringify(result));
      assert.ok(result.wasmMemoryBytes > 0 && result.wasmMemoryBytes < 128 * 1024 * 1024, JSON.stringify(result));
    }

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

    const rss = await stopRssSampler();
    assert.ok(rss.rssBytes > 0, "local process-tree RSS sampler did not capture any samples");

    process.stdout.write(JSON.stringify({
      workerd: "passed",
      startupMs: health.startupMs,
      initialWasmMemoryBytes: health.wasmMemoryBytes,
      smallV3VerifyMs: [smallA.verifyMs, smallB.verifyMs],
      smallV3Burst: smallBurst.summary,
      largeV1: {
        inputBytes: large.inputBytes,
        verifyMs: large.verifyMs,
        wasmMemoryBytes: large.wasmMemoryBytes,
      },
      largeV1Burst: largeBurst.summary,
      nearLimitV1: {
        inputBytes: nearLimitFixture.byteLength,
        verifyMs: nearLimitBurst.results.map((result) => result.verifyMs),
        wasmMemoryBytes: nearLimitBurst.results.map((result) => result.wasmMemoryBytes),
      },
      nearLimitV1Burst: nearLimitBurst.summary,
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
      localHostProcessTreeRss: {
        peakBytes: rss.rssBytes,
        peakMiB: Number((rss.rssBytes / (1024 * 1024)).toFixed(2)),
        maxProcessCount: rss.processCount,
        samples: rss.samples,
      },
      rejectedInputs: malformedResults,
      note: "process-tree RSS includes local Wrangler/workerd processes and is not per-isolate or hosted Cloudflare memory; overlapping requests measure queueing, not parallel CPU execution",
    }, null, 2) + "\n");
  } finally {
    await stopRssSampler();
    await stopWorker();
  }
}

main().catch((error) => {
  process.stderr.write(String(error.stack || error) + "\n");
  process.exitCode = 1;
});
