-- DRAFT ASSERTIONS ONLY. Run after 0049 in a disposable database.
DO $assertions$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='marketplace' AND p.proname='is_artifact_signer_continuous') THEN RAISE EXCEPTION 'missing signer continuity verifier gate'; END IF;
  IF position('p_signer_fingerprint = previous_signer_fingerprint' IN pg_get_functiondef('marketplace.is_artifact_signer_continuous(uuid,uuid,character varying,jsonb)'::regprocedure)) = 0 THEN RAISE EXCEPTION 'signer continuity must accept an unchanged signer without rotation proof'; END IF;
  IF position('proofOfRotationVerified' IN pg_get_functiondef('marketplace.is_artifact_signer_continuous(uuid,uuid,character varying,jsonb)'::regprocedure)) = 0 THEN RAISE EXCEPTION 'signer continuity must require verified rotation evidence when signer changes'; END IF;
  IF position('previous_artifact.approval_status = ''approved''' IN pg_get_functiondef('marketplace.is_artifact_signer_continuous(uuid,uuid,character varying,jsonb)'::regprocedure)) = 0 THEN RAISE EXCEPTION 'signer continuity must use a previously approved artifact'; END IF;
  IF position('previous_artifact.scan_status = ''clean''' IN pg_get_functiondef('marketplace.is_artifact_signer_continuous(uuid,uuid,character varying,jsonb)'::regprocedure)) = 0 THEN RAISE EXCEPTION 'signer continuity must use a previously clean artifact'; END IF;
  IF position('approvedStoragePromotion' IN pg_get_functiondef('marketplace.enforce_globe_hosted_artifact_release_gate()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'release gate must resolve the original quarantine object after promotion'; END IF;
  IF position('approvedStoragePromotion' IN pg_get_functiondef('marketplace.revoke_distribution_on_artifact_security_regression()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'security regression must verify the original quarantine scan receipt after promotion'; END IF;
  IF position('artifactSha256' IN pg_get_functiondef('marketplace.enforce_globe_hosted_artifact_release_gate()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'release gate must bind signer evidence to the exact APK hash'; END IF;
  IF position('quarantineStorageObjectVersionId' IN pg_get_functiondef('marketplace.enforce_globe_hosted_artifact_release_gate()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'release gate must bind signer evidence to the original quarantine object version'; END IF;
  IF position('signerFingerprint' IN pg_get_functiondef('marketplace.enforce_globe_hosted_artifact_release_gate()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'release gate must bind signer evidence to the artifact signer fingerprint'; END IF;
  IF position('verifiedAt' IN pg_get_functiondef('marketplace.reconcile_artifact_scan_security_state()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'scan reconciliation must require timestamped signer verification evidence'; END IF;
  IF position('artifactSha256' IN pg_get_functiondef('marketplace.revoke_distribution_on_artifact_security_regression()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'security regression must bind signer evidence to the exact APK hash'; END IF;
  IF position('quarantineStorageObjectVersionId' IN pg_get_functiondef('marketplace.revoke_distribution_on_artifact_security_regression()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'security regression must bind signer evidence to the original quarantine object version'; END IF;
  IF position('signerFingerprint' IN pg_get_functiondef('marketplace.revoke_distribution_on_artifact_security_regression()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'security regression must bind signer evidence to the artifact signer fingerprint'; END IF;
  IF position('artifactSha256' IN pg_get_functiondef('marketplace.reconcile_artifact_scan_security_state()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'scan reconciliation must bind signer evidence to the exact APK hash'; END IF;
  IF position('quarantineStorageObjectVersionId' IN pg_get_functiondef('marketplace.reconcile_artifact_scan_security_state()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'scan reconciliation must bind signer evidence to the original quarantine object version'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='distribution_sources_artifact_security_gate' AND NOT tgisinternal) THEN RAISE EXCEPTION 'missing artifact publication security gate'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='app_artifacts_security_regression_revoke' AND NOT tgisinternal) THEN RAISE EXCEPTION 'missing artifact regression revocation trigger'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='app_artifact_scan_runs_security_reconciliation' AND NOT tgisinternal) THEN RAISE EXCEPTION 'missing scan-run reconciliation trigger'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='app_artifact_scan_runs_manual_review_idx') THEN RAISE EXCEPTION 'missing scan manual-review index'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='app_artifact_scan_provider_jobs_manual_review_idx') THEN RAISE EXCEPTION 'missing provider-job manual-review index'; END IF;
END
$assertions$;
