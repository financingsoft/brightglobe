-- DRAFT ASSERTIONS ONLY. Run after 0049 in a disposable database.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='distribution_sources_artifact_security_gate' AND NOT tgisinternal) THEN RAISE EXCEPTION 'missing artifact publication security gate'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='app_artifacts_security_regression_revoke' AND NOT tgisinternal) THEN RAISE EXCEPTION 'missing artifact regression revocation trigger'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='app_artifact_scan_runs_security_reconciliation' AND NOT tgisinternal) THEN RAISE EXCEPTION 'missing scan-run reconciliation trigger'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='app_artifact_scan_runs_manual_review_idx') THEN RAISE EXCEPTION 'missing scan manual-review index'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='app_artifact_scan_provider_jobs_manual_review_idx') THEN RAISE EXCEPTION 'missing provider-job manual-review index'; END IF;
END $$;
