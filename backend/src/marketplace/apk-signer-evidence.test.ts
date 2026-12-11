import assert from "node:assert/strict";
import test from "node:test";
import { hasVerifiedApkSignerEvidence } from "./apk-signer-evidence.js";

const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const OBJECT_VERSION = "019b9d40-7c00-7000-8000-000000000001";
const NOW = new Date("2026-12-11T12:00:00.000Z");
const BASE_SIGNER_VERIFICATION: Record<string, unknown> = {
  verified: true,
  verifierVersion: "avast-apkverifier@d0e1a791",
  signatureScheme: "v3",
  signerFingerprint: HASH,
  artifactSha256: HASH,
  quarantineStorageObjectVersionId: OBJECT_VERSION,
  evidenceSha256: OTHER_HASH,
  verifiedAt: "2026-12-11T11:59:00.000Z",
  proofOfRotationVerified: false
};

function input(overrides: Partial<Parameters<typeof hasVerifiedApkSignerEvidence>[0]> = {}): Parameters<typeof hasVerifiedApkSignerEvidence>[0] {
  return {
    provenance: {
      uploadSessionId: "019b9d40-7c00-7000-8000-000000000002",
      signerVerification: { ...BASE_SIGNER_VERIFICATION }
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
        ...BASE_SIGNER_VERIFICATION,
        artifactSha256: OTHER_HASH
      }
    }
  })), false);
});

test("rejects evidence for a different quarantine object version", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...BASE_SIGNER_VERIFICATION,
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
        ...BASE_SIGNER_VERIFICATION
      }
    }
  });
  assert.equal(hasVerifiedApkSignerEvidence(promoted), true);
});

test("rejects malformed or future-dated verification metadata", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...BASE_SIGNER_VERIFICATION,
        verifiedAt: "not-a-date"
      }
    }
  })), false);
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...BASE_SIGNER_VERIFICATION,
        verifiedAt: "2026-12-11T12:10:00.000Z"
      }
    }
  })), false);
});

test("requires a valid lineage when proof of rotation is claimed", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...BASE_SIGNER_VERIFICATION,
        proofOfRotationVerified: true,
        signerLineage: [OTHER_HASH, HASH]
      }
    }
  })), true);
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...BASE_SIGNER_VERIFICATION,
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
        ...BASE_SIGNER_VERIFICATION,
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
        ...BASE_SIGNER_VERIFICATION,
        signerLineage: [OTHER_HASH]
      }
    }
  }), false);
  assert.equal(hasVerifiedApkSignerEvidence({
    ...rotated,
    provenance: {
      signerVerification: {
        ...BASE_SIGNER_VERIFICATION,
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

test("rejects APK signature schemes that the approved verifier does not support", () => {
  assert.equal(hasVerifiedApkSignerEvidence(input({
    provenance: {
      signerVerification: {
        ...BASE_SIGNER_VERIFICATION,
        signatureScheme: "v4"
      }
    }
  })), false);
});
