import assert from "node:assert/strict";
import test from "node:test";
import { hasVerifiedApkSignerEvidence } from "./apk-signer-evidence.js";

const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const OBJECT_VERSION = "019b9d40-7c00-7000-8000-000000000001";
const NOW = new Date("2026-12-11T12:00:00.000Z");

function input(overrides: Partial<Parameters<typeof hasVerifiedApkSignerEvidence>[0]> = {}) {
  return {
    provenance: {
      uploadSessionId: "019b9d40-7c00-7000-8000-000000000002",
      signerVerification: {
        verified: true,
        verifierVersion: "avast-apkverifier@d0e1a791",
        signatureScheme: "v3",
        signerFingerprint: HASH,
        artifactSha256: HASH,
        quarantineStorageObjectVersionId: OBJECT_VERSION,
        evidenceSha256: OTHER_HASH,
        verifiedAt: "2026-12-11T11:59:00.000Z",
        proofOfRotationVerified: false
      }
    },
    artifactSha256: HASH,
    quarantineStorageObjectVersionId: OBJECT_VERSION,
    artifactStorageObjectVersionId: OBJECT_VERSION,
    artifactSignerFingerprint: HASH,
    scanSignerFingerprint: HASH,
    now: NOW,
    ...overrides
  };
}

test("accepts verified signer evidence bound to the exact APK and quarantine object", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input()), true);
});

test("does not treat a 64-character fingerprint as signer verification", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: { signerFingerprint: HASH },
    artifactSignerFingerprint: HASH,
    scanSignerFingerprint: HASH
  })), false);
});

test("rejects evidence for a different APK hash", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...input().provenance.signerVerification as Record<string, unknown>,
        artifactSha256: OTHER_HASH
      }
    }
  })), false);
});

test("rejects evidence for a different quarantine object version", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...input().provenance.signerVerification as Record<string, unknown>,
        quarantineStorageObjectVersionId: "019b9d40-7c00-7000-8000-000000000003"
      }
    }
  })), false);
});

test("rejects disagreement between artifact and scan signer fingerprints", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({ scanSignerFingerprint: OTHER_HASH })), false);
});

test("resolves the original quarantine object after approved-storage promotion", () => {
  const promoted = input({
    artifactStorageObjectVersionId: "019b9d40-7c00-7000-8000-000000000004",
    provenance: {
      approvedStoragePromotion: { sourceStorageObjectVersionId: OBJECT_VERSION },
      signerVerification: {
        ...input().provenance.signerVerification as Record<string, unknown>
      }
    }
  });
  assert.equal(hasVerifiedApkSignerEvidence(promoted), true);
});

test("rejects malformed or future-dated verification metadata", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...input().provenance.signerVerification as Record<string, unknown>,
        verifiedAt: "not-a-date"
      }
    }
  })), false);
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...input().provenance.signerVerification as Record<string, unknown>,
        verifiedAt: "2026-12-11T12:10:00.000Z"
      }
    }
  })), false);
});

test("requires a valid lineage when proof of rotation is claimed", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...input().provenance.signerVerification as Record<string, unknown>,
        proofOfRotationVerified: true,
        signerLineage: [OTHER_HASH, HASH]
      }
    }
  })), true);
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...input().provenance.signerVerification as Record<string, unknown>,
        proofOfRotationVerified: true,
        signerLineage: [OTHER_HASH, "invalid"]
      }
    }
  })), false);
});

test("requires verified previous-signer lineage when the approved signer changes", () => {
  const rotated = input({
    artifactSignerFingerprint: OTHER_HASH,
    scanSignerFingerprint: OTHER_HASH,
    provenance: {
      signerVerification: {
        ...input().provenance.signerVerification as Record<string, unknown>,
        signerFingerprint: OTHER_HASH,
        proofOfRotationVerified: true,
        signerLineage: [HASH, OTHER_HASH]
      }
    },
    previousSignerFingerprint: HASH
  });
  assert.equal(hasVerifiedApkSignerEvidence(rotated), true);
  assert.equal(hasVerifiedApkSignerEvidence({
    ...rotated,
    provenance: {
      signerVerification: {
        ...rotated.provenance.signerVerification as Record<string, unknown>,
        signerLineage: [OTHER_HASH]
      }
    }
  }), false);
  assert.equal(hasVerifiedApkSignerEvidence({
    ...rotated,
    provenance: {
      signerVerification: {
        ...rotated.provenance.signerVerification as Record<string, unknown>,
        proofOfRotationVerified: false,
        signerLineage: []
      }
    }
  }), false);
});

test("does not use malformed historical signer fingerprints as continuity evidence", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    previousSignerFingerprint: "not-a-fingerprint"
  })), false);
});
