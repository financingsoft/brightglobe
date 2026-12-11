const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const SIGNATURE_SCHEMES = new Set(["v1", "v2", "v3", "v3.1", "v4"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export interface VerifiedApkSignerEvidenceInput {
  provenance: unknown;
  artifactSha256: string;
  quarantineStorageObjectVersionId: string;
  artifactStorageObjectVersionId: string;
  artifactSignerFingerprint: string | null;
  scanSignerFingerprint: string | null;
  previousSignerFingerprint?: string | null;
  now?: Date;
}

/**
 * A fingerprint-shaped string is not proof of APK signature verification.
 * Only accept structured verifier evidence bound to this exact APK hash and
 * original quarantine object version, and require the artifact/scan records
 * to agree on the signer identity.
 */
export function hasVerifiedApkSignerEvidence(input: VerifiedApkSignerEvidenceInput): boolean {
  if (!SHA256_PATTERN.test(input.artifactSha256) || !input.quarantineStorageObjectVersionId || !input.artifactStorageObjectVersionId) return false;
  const provenance = asRecord(input.provenance);
  const verification = asRecord(provenance?.signerVerification);
  if (!verification) return false;

  const promotion = asRecord(provenance?.approvedStoragePromotion);
  const originalObjectVersionId =
    typeof promotion?.sourceStorageObjectVersionId === "string"
      ? promotion.sourceStorageObjectVersionId
      : input.artifactStorageObjectVersionId;

  const fingerprint = input.artifactSignerFingerprint;
  if (!fingerprint || !SHA256_PATTERN.test(fingerprint) ||
      input.scanSignerFingerprint !== fingerprint ||
      verification.signerFingerprint !== fingerprint) return false;

  if (verification.verified !== true ||
      verification.artifactSha256 !== input.artifactSha256 ||
      verification.quarantineStorageObjectVersionId !== input.quarantineStorageObjectVersionId ||
      originalObjectVersionId !== input.quarantineStorageObjectVersionId ||
      typeof verification.verifierVersion !== "string" ||
      verification.verifierVersion.trim().length === 0 ||
      verification.verifierVersion.length > 128 ||
      typeof verification.signatureScheme !== "string" ||
      !SIGNATURE_SCHEMES.has(verification.signatureScheme) ||
      typeof verification.evidenceSha256 !== "string" ||
      !SHA256_PATTERN.test(verification.evidenceSha256) ||
      typeof verification.verifiedAt !== "string") return false;

  const verifiedAt = Date.parse(verification.verifiedAt);
  const now = input.now ?? new Date();
  if (!Number.isFinite(verifiedAt) || verifiedAt > now.getTime() + 5 * 60_000) return false;

  let lineage: string[] = [];
  if (verification.proofOfRotationVerified === true) {
    if (!Array.isArray(verification.signerLineage) || verification.signerLineage.length < 2 ||
        !verification.signerLineage.every((item) => typeof item === "string" && SHA256_PATTERN.test(item)) ||
        !verification.signerLineage.includes(fingerprint)) return false;
    lineage = verification.signerLineage as string[];
  } else if (verification.proofOfRotationVerified !== undefined &&
      verification.proofOfRotationVerified !== false) {
    return false;
  }

  const previousSigner = input.previousSignerFingerprint;
  if (previousSigner !== undefined && previousSigner !== null) {
    if (!SHA256_PATTERN.test(previousSigner)) return false;
    if (previousSigner !== fingerprint &&
        (verification.proofOfRotationVerified !== true || !lineage.includes(previousSigner))) return false;
  }

  return true;
}
