DO $behavior$
DECLARE v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
  WHERE conrelid='marketplace.review_enforcement_requests'::regclass
    AND conname='review_enforcement_requests_decision_check';
  IF v_def IS NULL
     OR position('approved_by_staff_principal_id <> requested_by_staff_principal_id' IN v_def)=0
     OR position('status = ''pending''' IN v_def)=0
     OR position('status = ANY' IN v_def)=0 THEN
    RAISE EXCEPTION 'Enforcement request state must require a second Staff Principal on final decisions';
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
  WHERE conrelid='marketplace.publisher_responses'::regclass
    AND conname='publisher_responses_published_pointer_check';
  IF v_def IS NULL OR position('published_revision_id IS NOT NULL' IN v_def)=0 THEN
    RAISE EXCEPTION 'A published publisher response must point to an approved revision';
  END IF;
  RAISE NOTICE 'Review enforcement and publisher response behavior assertions passed.';
END;
$behavior$;
