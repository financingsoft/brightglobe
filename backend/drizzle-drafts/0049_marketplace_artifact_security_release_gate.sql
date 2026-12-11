-- DRAFT ONLY. Enforce manual security approval, clean scan evidence and
-- verified signing identity before a Globe-hosted artifact can be distributed.
-- Do not apply to shared Neon without disposable PostgreSQL rehearsal and
-- separate explicit migration approval.

CREATE OR REPLACE FUNCTION marketplace.is_artifact_signer_continuous(
  p_artifact_id uuid,
  p_app_version_id uuid,
  p_signer_fingerprint varchar,
  p_provenance jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  previous_signer_fingerprint varchar(64);
BEGIN
  SELECT previous_artifact.signer_fingerprint
  INTO previous_signer_fingerprint
  FROM marketplace.app_artifacts previous_artifact
  INNER JOIN marketplace.app_versions previous_version
    ON previous_version.id = previous_artifact.app_version_id
  INNER JOIN marketplace.app_versions current_version
    ON current_version.id = p_app_version_id
  WHERE previous_version.app_id = current_version.app_id
    AND previous_artifact.id <> p_artifact_id
    AND previous_artifact.approval_status = 'approved'
    AND previous_artifact.scan_status = 'clean'
    AND previous_artifact.signer_fingerprint IS NOT NULL
  ORDER BY previous_artifact.created_at DESC, previous_artifact.id DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN true;
  END IF;
  IF previous_signer_fingerprint IS NULL
     OR previous_signer_fingerprint !~ '^[a-f0-9]{64}$' THEN
    RETURN false;
  END IF;
  IF p_signer_fingerprint = previous_signer_fingerprint THEN
    RETURN true;
  END IF;

  RETURN COALESCE(p_provenance #>> '{signerVerification,proofOfRotationVerified}', 'false') = 'true'
    AND COALESCE(p_provenance #> '{signerVerification,signerLineage}', '[]'::jsonb)
      @> to_jsonb(ARRAY[previous_signer_fingerprint]);
END;
$$;

CREATE OR REPLACE FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  artifact_record marketplace.app_artifacts%ROWTYPE;
BEGIN
  IF NEW.source_type <> 'globe_hosted_verified' OR NEW.status <> 'active' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO artifact_record
  FROM marketplace.app_artifacts
  WHERE id = NEW.artifact_id
  FOR SHARE;

  IF NOT FOUND
     OR artifact_record.approval_status <> 'approved'
     OR artifact_record.scan_status <> 'clean'
     OR artifact_record.signer_fingerprint IS NULL
     OR artifact_record.signer_fingerprint !~ '^[a-f0-9]{64}$'
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}     OR NOT marketplace.is_artifact_signer_continuous(
       artifact_record.id, artifact_record.app_version_id,
       artifact_record.signer_fingerprint, artifact_record.provenance
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status, verified signer evidence and signer continuity.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
      AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
      AND scan.signer_fingerprint = artifact_record.signer_fingerprint
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_scan_evidence_check',
      MESSAGE = 'A clean scan receipt for the exact artifact hash and verified signer is required.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER distribution_sources_artifact_security_gate
BEFORE INSERT OR UPDATE OF status, source_type, artifact_id
ON marketplace.distribution_sources
FOR EACH ROW
EXECUTE FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate();

CREATE OR REPLACE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NEW.signer_fingerprint !~ '^[a-f0-9]{64}$'
     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}     OR NOT marketplace.is_artifact_signer_continuous(NEW.id, NEW.app_version_id, NEW.signer_fingerprint, NEW.provenance)
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
         AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND scan.signer_fingerprint = NEW.signer_fingerprint
     ) THEN
    UPDATE marketplace.distribution_sources
    SET status = 'withdrawn',
        verification_status = 'revoked',
        updated_at = now()
    WHERE artifact_id = NEW.id
      AND source_type = 'globe_hosted_verified'
      AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifacts_security_regression_revoke
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id, provenance
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND COALESCE(artifact.provenance #>> '{signerVerification,verified}', 'false') = 'true'
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifierVersion}', '') IS NOT NULL
         AND COALESCE(artifact.provenance #>> '{signerVerification,signatureScheme}', '') IN ('v1','v2','v3','v3.1','v4')
         AND COALESCE(artifact.provenance #>> '{signerVerification,evidenceSha256}', '') ~ '^[a-f0-9]{64}         AND marketplace.is_artifact_signer_continuous(
           artifact.id, artifact.app_version_id, NEW.signer_fingerprint, artifact.provenance
         )
        THEN 'clean'
        ELSE 'suspicious'
      END,
      signer_fingerprint = CASE
        WHEN NEW.signer_fingerprint IS NOT NULL THEN NEW.signer_fingerprint
        ELSE artifact.signer_fingerprint
      END
  WHERE COALESCE(NULLIF(artifact.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact.storage_object_version_id) = NEW.quarantine_storage_object_version_id
    AND artifact.sha256 = NEW.sha256;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifact_scan_runs_security_reconciliation
AFTER UPDATE OF verdict, completed_at, signer_fingerprint, sha256
ON marketplace.app_artifact_scan_runs
FOR EACH ROW
EXECUTE FUNCTION marketplace.reconcile_artifact_scan_security_state();

CREATE INDEX app_artifact_scan_runs_manual_review_idx
  ON marketplace.app_artifact_scan_runs(created_at)
  WHERE verdict = 'suspicious';

CREATE INDEX app_artifact_scan_provider_jobs_manual_review_idx
  ON marketplace.app_artifact_scan_provider_jobs(created_at)
  WHERE status = 'manual_review';

REVOKE ALL ON FUNCTION marketplace.is_artifact_signer_continuous(uuid, uuid, varchar, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.revoke_distribution_on_artifact_security_regression() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.reconcile_artifact_scan_security_state() FROM PUBLIC;

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,artifactSha256}', '') <> artifact_record.sha256
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signerFingerprint}', '') <> artifact_record.signer_fingerprint
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,quarantineStorageObjectVersionId}', '') <>
       COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)::text
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifiedAt}', '') IS NULL
     OR NOT marketplace.is_artifact_signer_continuous(
       artifact_record.id, artifact_record.app_version_id,
       artifact_record.signer_fingerprint, artifact_record.provenance
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status, verified signer evidence and signer continuity.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
      AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
      AND scan.signer_fingerprint = artifact_record.signer_fingerprint
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_scan_evidence_check',
      MESSAGE = 'A clean scan receipt for the exact artifact hash and verified signer is required.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER distribution_sources_artifact_security_gate
BEFORE INSERT OR UPDATE OF status, source_type, artifact_id
ON marketplace.distribution_sources
FOR EACH ROW
EXECUTE FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate();

CREATE OR REPLACE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NEW.signer_fingerprint !~ '^[a-f0-9]{64}$'
     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}$'
     OR NOT marketplace.is_artifact_signer_continuous(NEW.id, NEW.app_version_id, NEW.signer_fingerprint, NEW.provenance)
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
         AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND scan.signer_fingerprint = NEW.signer_fingerprint
     ) THEN
    UPDATE marketplace.distribution_sources
    SET status = 'withdrawn',
        verification_status = 'revoked',
        updated_at = now()
    WHERE artifact_id = NEW.id
      AND source_type = 'globe_hosted_verified'
      AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifacts_security_regression_revoke
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id, provenance
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND COALESCE(artifact.provenance #>> '{signerVerification,verified}', 'false') = 'true'
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifierVersion}', '') IS NOT NULL
         AND COALESCE(artifact.provenance #>> '{signerVerification,signatureScheme}', '') IN ('v1','v2','v3','v3.1','v4')
         AND COALESCE(artifact.provenance #>> '{signerVerification,evidenceSha256}', '') ~ '^[a-f0-9]{64}$'
         AND marketplace.is_artifact_signer_continuous(
           artifact.id, artifact.app_version_id, NEW.signer_fingerprint, artifact.provenance
         )
        THEN 'clean'
        ELSE 'suspicious'
      END,
      signer_fingerprint = CASE
        WHEN NEW.signer_fingerprint IS NOT NULL THEN NEW.signer_fingerprint
        ELSE artifact.signer_fingerprint
      END
  WHERE artifact.storage_object_version_id = NEW.quarantine_storage_object_version_id
    AND artifact.sha256 = NEW.sha256;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifact_scan_runs_security_reconciliation
AFTER UPDATE OF verdict, completed_at, signer_fingerprint, sha256
ON marketplace.app_artifact_scan_runs
FOR EACH ROW
EXECUTE FUNCTION marketplace.reconcile_artifact_scan_security_state();

CREATE INDEX app_artifact_scan_runs_manual_review_idx
  ON marketplace.app_artifact_scan_runs(created_at)
  WHERE verdict = 'suspicious';

CREATE INDEX app_artifact_scan_provider_jobs_manual_review_idx
  ON marketplace.app_artifact_scan_provider_jobs(created_at)
  WHERE status = 'manual_review';

REVOKE ALL ON FUNCTION marketplace.is_artifact_signer_continuous(uuid, uuid, varchar, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.revoke_distribution_on_artifact_security_regression() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.reconcile_artifact_scan_security_state() FROM PUBLIC;

     OR COALESCE(NEW.provenance #>> '{signerVerification,artifactSha256}', '') <> NEW.sha256
     OR COALESCE(NEW.provenance #>> '{signerVerification,signerFingerprint}', '') <> NEW.signer_fingerprint
     OR COALESCE(NEW.provenance #>> '{signerVerification,quarantineStorageObjectVersionId}', '') <>
       COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)::text
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifiedAt}', '') IS NULL
     OR NOT marketplace.is_artifact_signer_continuous(NEW.id, NEW.app_version_id, NEW.signer_fingerprint, NEW.provenance)
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
         AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND scan.signer_fingerprint = NEW.signer_fingerprint
     ) THEN
    UPDATE marketplace.distribution_sources
    SET status = 'withdrawn',
        verification_status = 'revoked',
        updated_at = now()
    WHERE artifact_id = NEW.id
      AND source_type = 'globe_hosted_verified'
      AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifacts_security_regression_revoke
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id, provenance
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND COALESCE(artifact.provenance #>> '{signerVerification,verified}', 'false') = 'true'
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifierVersion}', '') IS NOT NULL
         AND COALESCE(artifact.provenance #>> '{signerVerification,signatureScheme}', '') IN ('v1','v2','v3','v3.1','v4')
         AND COALESCE(artifact.provenance #>> '{signerVerification,evidenceSha256}', '') ~ '^[a-f0-9]{64}$'
         AND marketplace.is_artifact_signer_continuous(
           artifact.id, artifact.app_version_id, NEW.signer_fingerprint, artifact.provenance
         )
        THEN 'clean'
        ELSE 'suspicious'
      END,
      signer_fingerprint = CASE
        WHEN NEW.signer_fingerprint IS NOT NULL THEN NEW.signer_fingerprint
        ELSE artifact.signer_fingerprint
      END
  WHERE artifact.storage_object_version_id = NEW.quarantine_storage_object_version_id
    AND artifact.sha256 = NEW.sha256;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifact_scan_runs_security_reconciliation
AFTER UPDATE OF verdict, completed_at, signer_fingerprint, sha256
ON marketplace.app_artifact_scan_runs
FOR EACH ROW
EXECUTE FUNCTION marketplace.reconcile_artifact_scan_security_state();

CREATE INDEX app_artifact_scan_runs_manual_review_idx
  ON marketplace.app_artifact_scan_runs(created_at)
  WHERE verdict = 'suspicious';

CREATE INDEX app_artifact_scan_provider_jobs_manual_review_idx
  ON marketplace.app_artifact_scan_provider_jobs(created_at)
  WHERE status = 'manual_review';

REVOKE ALL ON FUNCTION marketplace.is_artifact_signer_continuous(uuid, uuid, varchar, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.revoke_distribution_on_artifact_security_regression() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.reconcile_artifact_scan_security_state() FROM PUBLIC;

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,artifactSha256}', '') <> artifact_record.sha256
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signerFingerprint}', '') <> artifact_record.signer_fingerprint
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,quarantineStorageObjectVersionId}', '') <>
       COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)::text
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifiedAt}', '') IS NULL
     OR NOT marketplace.is_artifact_signer_continuous(
       artifact_record.id, artifact_record.app_version_id,
       artifact_record.signer_fingerprint, artifact_record.provenance
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status, verified signer evidence and signer continuity.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
      AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
      AND scan.signer_fingerprint = artifact_record.signer_fingerprint
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_scan_evidence_check',
      MESSAGE = 'A clean scan receipt for the exact artifact hash and verified signer is required.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER distribution_sources_artifact_security_gate
BEFORE INSERT OR UPDATE OF status, source_type, artifact_id
ON marketplace.distribution_sources
FOR EACH ROW
EXECUTE FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate();

CREATE OR REPLACE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NEW.signer_fingerprint !~ '^[a-f0-9]{64}$'
     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}$'
     OR NOT marketplace.is_artifact_signer_continuous(NEW.id, NEW.app_version_id, NEW.signer_fingerprint, NEW.provenance)
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
         AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND scan.signer_fingerprint = NEW.signer_fingerprint
     ) THEN
    UPDATE marketplace.distribution_sources
    SET status = 'withdrawn',
        verification_status = 'revoked',
        updated_at = now()
    WHERE artifact_id = NEW.id
      AND source_type = 'globe_hosted_verified'
      AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifacts_security_regression_revoke
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id, provenance
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND COALESCE(artifact.provenance #>> '{signerVerification,verified}', 'false') = 'true'
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifierVersion}', '') IS NOT NULL
         AND COALESCE(artifact.provenance #>> '{signerVerification,signatureScheme}', '') IN ('v1','v2','v3','v3.1','v4')
         AND COALESCE(artifact.provenance #>> '{signerVerification,evidenceSha256}', '') ~ '^[a-f0-9]{64}$'
         AND marketplace.is_artifact_signer_continuous(
           artifact.id, artifact.app_version_id, NEW.signer_fingerprint, artifact.provenance
         )
        THEN 'clean'
        ELSE 'suspicious'
      END,
      signer_fingerprint = CASE
        WHEN NEW.signer_fingerprint IS NOT NULL THEN NEW.signer_fingerprint
        ELSE artifact.signer_fingerprint
      END
  WHERE artifact.storage_object_version_id = NEW.quarantine_storage_object_version_id
    AND artifact.sha256 = NEW.sha256;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifact_scan_runs_security_reconciliation
AFTER UPDATE OF verdict, completed_at, signer_fingerprint, sha256
ON marketplace.app_artifact_scan_runs
FOR EACH ROW
EXECUTE FUNCTION marketplace.reconcile_artifact_scan_security_state();

CREATE INDEX app_artifact_scan_runs_manual_review_idx
  ON marketplace.app_artifact_scan_runs(created_at)
  WHERE verdict = 'suspicious';

CREATE INDEX app_artifact_scan_provider_jobs_manual_review_idx
  ON marketplace.app_artifact_scan_provider_jobs(created_at)
  WHERE status = 'manual_review';

REVOKE ALL ON FUNCTION marketplace.is_artifact_signer_continuous(uuid, uuid, varchar, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.revoke_distribution_on_artifact_security_regression() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.reconcile_artifact_scan_security_state() FROM PUBLIC;

         AND COALESCE(artifact.provenance #>> '{signerVerification,artifactSha256}', '') = artifact.sha256
         AND COALESCE(artifact.provenance #>> '{signerVerification,signerFingerprint}', '') = NEW.signer_fingerprint
         AND COALESCE(artifact.provenance #>> '{signerVerification,quarantineStorageObjectVersionId}', '') = NEW.quarantine_storage_object_version_id::text
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifiedAt}', '') IS NOT NULL
         AND marketplace.is_artifact_signer_continuous(
           artifact.id, artifact.app_version_id, NEW.signer_fingerprint, artifact.provenance
         )
        THEN 'clean'
        ELSE 'suspicious'
      END,
      signer_fingerprint = CASE
        WHEN NEW.signer_fingerprint IS NOT NULL THEN NEW.signer_fingerprint
        ELSE artifact.signer_fingerprint
      END
  WHERE artifact.storage_object_version_id = NEW.quarantine_storage_object_version_id
    AND artifact.sha256 = NEW.sha256;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifact_scan_runs_security_reconciliation
AFTER UPDATE OF verdict, completed_at, signer_fingerprint, sha256
ON marketplace.app_artifact_scan_runs
FOR EACH ROW
EXECUTE FUNCTION marketplace.reconcile_artifact_scan_security_state();

CREATE INDEX app_artifact_scan_runs_manual_review_idx
  ON marketplace.app_artifact_scan_runs(created_at)
  WHERE verdict = 'suspicious';

CREATE INDEX app_artifact_scan_provider_jobs_manual_review_idx
  ON marketplace.app_artifact_scan_provider_jobs(created_at)
  WHERE status = 'manual_review';

REVOKE ALL ON FUNCTION marketplace.is_artifact_signer_continuous(uuid, uuid, varchar, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.revoke_distribution_on_artifact_security_regression() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.reconcile_artifact_scan_security_state() FROM PUBLIC;

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,artifactSha256}', '') <> artifact_record.sha256
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signerFingerprint}', '') <> artifact_record.signer_fingerprint
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,quarantineStorageObjectVersionId}', '') <>
       COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)::text
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifiedAt}', '') IS NULL
     OR NOT marketplace.is_artifact_signer_continuous(
       artifact_record.id, artifact_record.app_version_id,
       artifact_record.signer_fingerprint, artifact_record.provenance
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status, verified signer evidence and signer continuity.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
      AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
      AND scan.signer_fingerprint = artifact_record.signer_fingerprint
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_scan_evidence_check',
      MESSAGE = 'A clean scan receipt for the exact artifact hash and verified signer is required.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER distribution_sources_artifact_security_gate
BEFORE INSERT OR UPDATE OF status, source_type, artifact_id
ON marketplace.distribution_sources
FOR EACH ROW
EXECUTE FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate();

CREATE OR REPLACE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NEW.signer_fingerprint !~ '^[a-f0-9]{64}$'
     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}$'
     OR NOT marketplace.is_artifact_signer_continuous(NEW.id, NEW.app_version_id, NEW.signer_fingerprint, NEW.provenance)
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
         AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND scan.signer_fingerprint = NEW.signer_fingerprint
     ) THEN
    UPDATE marketplace.distribution_sources
    SET status = 'withdrawn',
        verification_status = 'revoked',
        updated_at = now()
    WHERE artifact_id = NEW.id
      AND source_type = 'globe_hosted_verified'
      AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifacts_security_regression_revoke
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id, provenance
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND COALESCE(artifact.provenance #>> '{signerVerification,verified}', 'false') = 'true'
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifierVersion}', '') IS NOT NULL
         AND COALESCE(artifact.provenance #>> '{signerVerification,signatureScheme}', '') IN ('v1','v2','v3','v3.1','v4')
         AND COALESCE(artifact.provenance #>> '{signerVerification,evidenceSha256}', '') ~ '^[a-f0-9]{64}$'
         AND marketplace.is_artifact_signer_continuous(
           artifact.id, artifact.app_version_id, NEW.signer_fingerprint, artifact.provenance
         )
        THEN 'clean'
        ELSE 'suspicious'
      END,
      signer_fingerprint = CASE
        WHEN NEW.signer_fingerprint IS NOT NULL THEN NEW.signer_fingerprint
        ELSE artifact.signer_fingerprint
      END
  WHERE artifact.storage_object_version_id = NEW.quarantine_storage_object_version_id
    AND artifact.sha256 = NEW.sha256;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifact_scan_runs_security_reconciliation
AFTER UPDATE OF verdict, completed_at, signer_fingerprint, sha256
ON marketplace.app_artifact_scan_runs
FOR EACH ROW
EXECUTE FUNCTION marketplace.reconcile_artifact_scan_security_state();

CREATE INDEX app_artifact_scan_runs_manual_review_idx
  ON marketplace.app_artifact_scan_runs(created_at)
  WHERE verdict = 'suspicious';

CREATE INDEX app_artifact_scan_provider_jobs_manual_review_idx
  ON marketplace.app_artifact_scan_provider_jobs(created_at)
  WHERE status = 'manual_review';

REVOKE ALL ON FUNCTION marketplace.is_artifact_signer_continuous(uuid, uuid, varchar, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.revoke_distribution_on_artifact_security_regression() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.reconcile_artifact_scan_security_state() FROM PUBLIC;

     OR COALESCE(NEW.provenance #>> '{signerVerification,artifactSha256}', '') <> NEW.sha256
     OR COALESCE(NEW.provenance #>> '{signerVerification,signerFingerprint}', '') <> NEW.signer_fingerprint
     OR COALESCE(NEW.provenance #>> '{signerVerification,quarantineStorageObjectVersionId}', '') <>
       COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)::text
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifiedAt}', '') IS NULL
     OR NOT marketplace.is_artifact_signer_continuous(NEW.id, NEW.app_version_id, NEW.signer_fingerprint, NEW.provenance)
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
         AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND scan.signer_fingerprint = NEW.signer_fingerprint
     ) THEN
    UPDATE marketplace.distribution_sources
    SET status = 'withdrawn',
        verification_status = 'revoked',
        updated_at = now()
    WHERE artifact_id = NEW.id
      AND source_type = 'globe_hosted_verified'
      AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifacts_security_regression_revoke
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id, provenance
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND COALESCE(artifact.provenance #>> '{signerVerification,verified}', 'false') = 'true'
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifierVersion}', '') IS NOT NULL
         AND COALESCE(artifact.provenance #>> '{signerVerification,signatureScheme}', '') IN ('v1','v2','v3','v3.1','v4')
         AND COALESCE(artifact.provenance #>> '{signerVerification,evidenceSha256}', '') ~ '^[a-f0-9]{64}$'
         AND marketplace.is_artifact_signer_continuous(
           artifact.id, artifact.app_version_id, NEW.signer_fingerprint, artifact.provenance
         )
        THEN 'clean'
        ELSE 'suspicious'
      END,
      signer_fingerprint = CASE
        WHEN NEW.signer_fingerprint IS NOT NULL THEN NEW.signer_fingerprint
        ELSE artifact.signer_fingerprint
      END
  WHERE artifact.storage_object_version_id = NEW.quarantine_storage_object_version_id
    AND artifact.sha256 = NEW.sha256;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifact_scan_runs_security_reconciliation
AFTER UPDATE OF verdict, completed_at, signer_fingerprint, sha256
ON marketplace.app_artifact_scan_runs
FOR EACH ROW
EXECUTE FUNCTION marketplace.reconcile_artifact_scan_security_state();

CREATE INDEX app_artifact_scan_runs_manual_review_idx
  ON marketplace.app_artifact_scan_runs(created_at)
  WHERE verdict = 'suspicious';

CREATE INDEX app_artifact_scan_provider_jobs_manual_review_idx
  ON marketplace.app_artifact_scan_provider_jobs(created_at)
  WHERE status = 'manual_review';

REVOKE ALL ON FUNCTION marketplace.is_artifact_signer_continuous(uuid, uuid, varchar, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.revoke_distribution_on_artifact_security_regression() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.reconcile_artifact_scan_security_state() FROM PUBLIC;

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,artifactSha256}', '') <> artifact_record.sha256
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signerFingerprint}', '') <> artifact_record.signer_fingerprint
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,quarantineStorageObjectVersionId}', '') <>
       COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)::text
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifiedAt}', '') IS NULL
     OR NOT marketplace.is_artifact_signer_continuous(
       artifact_record.id, artifact_record.app_version_id,
       artifact_record.signer_fingerprint, artifact_record.provenance
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status, verified signer evidence and signer continuity.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(artifact_record.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, artifact_record.storage_object_version_id)
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
      AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
      AND scan.signer_fingerprint = artifact_record.signer_fingerprint
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_scan_evidence_check',
      MESSAGE = 'A clean scan receipt for the exact artifact hash and verified signer is required.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER distribution_sources_artifact_security_gate
BEFORE INSERT OR UPDATE OF status, source_type, artifact_id
ON marketplace.distribution_sources
FOR EACH ROW
EXECUTE FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate();

CREATE OR REPLACE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NEW.signer_fingerprint !~ '^[a-f0-9]{64}$'
     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}$'
     OR NOT marketplace.is_artifact_signer_continuous(NEW.id, NEW.app_version_id, NEW.signer_fingerprint, NEW.provenance)
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = COALESCE(NULLIF(NEW.provenance #>> '{approvedStoragePromotion,sourceStorageObjectVersionId}', '')::uuid, NEW.storage_object_version_id)
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
         AND scan.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND scan.signer_fingerprint = NEW.signer_fingerprint
     ) THEN
    UPDATE marketplace.distribution_sources
    SET status = 'withdrawn',
        verification_status = 'revoked',
        updated_at = now()
    WHERE artifact_id = NEW.id
      AND source_type = 'globe_hosted_verified'
      AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifacts_security_regression_revoke
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id, provenance
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint ~ '^[a-f0-9]{64}$'
         AND COALESCE(artifact.provenance #>> '{signerVerification,verified}', 'false') = 'true'
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifierVersion}', '') IS NOT NULL
         AND COALESCE(artifact.provenance #>> '{signerVerification,signatureScheme}', '') IN ('v1','v2','v3','v3.1','v4')
         AND COALESCE(artifact.provenance #>> '{signerVerification,evidenceSha256}', '') ~ '^[a-f0-9]{64}$'
         AND marketplace.is_artifact_signer_continuous(
           artifact.id, artifact.app_version_id, NEW.signer_fingerprint, artifact.provenance
         )
        THEN 'clean'
        ELSE 'suspicious'
      END,
      signer_fingerprint = CASE
        WHEN NEW.signer_fingerprint IS NOT NULL THEN NEW.signer_fingerprint
        ELSE artifact.signer_fingerprint
      END
  WHERE artifact.storage_object_version_id = NEW.quarantine_storage_object_version_id
    AND artifact.sha256 = NEW.sha256;
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_artifact_scan_runs_security_reconciliation
AFTER UPDATE OF verdict, completed_at, signer_fingerprint, sha256
ON marketplace.app_artifact_scan_runs
FOR EACH ROW
EXECUTE FUNCTION marketplace.reconcile_artifact_scan_security_state();

CREATE INDEX app_artifact_scan_runs_manual_review_idx
  ON marketplace.app_artifact_scan_runs(created_at)
  WHERE verdict = 'suspicious';

CREATE INDEX app_artifact_scan_provider_jobs_manual_review_idx
  ON marketplace.app_artifact_scan_provider_jobs(created_at)
  WHERE status = 'manual_review';

REVOKE ALL ON FUNCTION marketplace.is_artifact_signer_continuous(uuid, uuid, varchar, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.revoke_distribution_on_artifact_security_regression() FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace.reconcile_artifact_scan_security_state() FROM PUBLIC;
