const assert = require("node:assert/strict");
const fs = require("node:fs");
require(process.env.WASM_EXEC);

async function main() {
  const go = new globalThis.Go();
  const wasm = fs.readFileSync(process.env.WASM);
  const { instance } = await WebAssembly.instantiate(wasm, go.importObject);
  let resolveReady;
  let rejectReady;
  let readyTimer;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
    readyTimer = setTimeout(() => reject(new Error("Go/Wasm readiness handshake timed out")), 5000);
  });
  globalThis.__GlobeApkVerifierReady = () => resolveReady();
  go.run(instance).catch(rejectReady);
  await ready;
  if (readyTimer) clearTimeout(readyTimer);
  globalThis.__GlobeApkVerifierReady = undefined;
  assert.ok(globalThis.GlobeApkVerifier, "Go/Wasm verifier API was not initialized");
  const apk = fs.readFileSync(process.env.FIXTURE);
  const bytes = new Uint8Array(apk.buffer, apk.byteOffset, apk.byteLength);
  const result = globalThis.GlobeApkVerifier.verify(bytes);
  assert.equal(result.verified, true, JSON.stringify(result));
  assert.equal(result.signatureSchemeId, 3, JSON.stringify(result));
  assert.equal(result.signerLineageSha256.length, 2, JSON.stringify(result));
  assert.equal(result.signerFingerprintsSha256.includes(result.signerLineageSha256.at(-1)), true, JSON.stringify(result));
  process.stdout.write("Go/Wasm APK verification and v3 signer-lineage smoke test passed.\n");
}
main().catch((error) => {
  process.stderr.write(String(error.stack || error) + "\n");
  process.exitCode = 1;
});
