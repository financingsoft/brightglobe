-- DRAFT ONLY. Enforce manual security approval, clean scan evidence and
-- verified signing identity before a Globe-hosted artifact can be distributed.
-- Do not apply to shared Neon without disposable PostgreSQL rehearsal and
-- separate explicit migration approval.

CREATE OR REPLACE FUNCTION marketplace.enforce_globe_hosted_artifact_release_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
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
     OR artifact_record.signer_fingerprint !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
      AND scan.signer_fingerprint ~ '^[a-f0-9]{64}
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint !~ '^[a-f0-9]{64}
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
         AND scan.signer_fingerprint ~ '^[a-f0-9]{64}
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
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint ~ '^[a-f0-9]{64}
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

         AND COALESCE(artifact.provenance #>> '{signerVerification,verified}', 'false') = 'true'
         AND NULLIF(artifact.provenance #>> '{signerVerification,verifierVersion}', '') IS NOT NULL
         AND COALESCE(artifact.provenance #>> '{signerVerification,signatureScheme}', '') IN ('v1','v2','v3','v3.1','v4')
         AND COALESCE(artifact.provenance #>> '{signerVerification,evidenceSha256}', '') ~ '^[a-f0-9]{64}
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(NEW.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(NEW.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(NEW.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(NEW.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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

     OR COALESCE(artifact_record.provenance #>> '{signerVerification,verified}', 'false') <> 'true'
     OR NULLIF(artifact_record.provenance #>> '{signerVerification,verifierVersion}', '') IS NULL
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,signatureScheme}', '') NOT IN ('v1','v2','v3','v3.1','v4')
     OR COALESCE(artifact_record.provenance #>> '{signerVerification,evidenceSha256}', '') !~ '^[a-f0-9]{64}
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'distribution_sources_security_gate_check',
      MESSAGE = 'Globe-hosted artifacts require manual approval, clean scan status and a verified signer fingerprint.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_artifact_scan_runs scan
    WHERE scan.quarantine_storage_object_version_id = artifact_record.storage_object_version_id
      AND scan.sha256 = artifact_record.sha256
      AND scan.verdict = 'clean'
      AND scan.completed_at IS NOT NULL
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
AS $
BEGIN
  IF NEW.approval_status <> 'approved'
     OR NEW.scan_status <> 'clean'
     OR NEW.signer_fingerprint IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM marketplace.app_artifact_scan_runs scan
       WHERE scan.quarantine_storage_object_version_id = NEW.storage_object_version_id
         AND scan.sha256 = NEW.sha256
         AND scan.verdict = 'clean'
         AND scan.completed_at IS NOT NULL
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
AFTER UPDATE OF approval_status, scan_status, signer_fingerprint, sha256, storage_object_version_id
ON marketplace.app_artifacts
FOR EACH ROW
EXECUTE FUNCTION marketplace.revoke_distribution_on_artifact_security_regression();

CREATE OR REPLACE FUNCTION marketplace.reconcile_artifact_scan_security_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $
BEGIN
  UPDATE marketplace.app_artifacts artifact
  SET scan_status = CASE
        WHEN NEW.verdict = 'clean'
         AND NEW.completed_at IS NOT NULL
         AND NEW.signer_fingerprint IS NOT NULL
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
