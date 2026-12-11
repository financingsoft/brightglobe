--> statement-breakpoint
-- Extend the existing action-bound step-up allowlist for incident command.
-- Preserve every previously supported operation; do not grant any staff role.
ALTER TABLE public.staff_step_up_grants
  DROP CONSTRAINT staff_step_up_operation_check;
--> statement-breakpoint
ALTER TABLE public.staff_step_up_grants
  ADD CONSTRAINT staff_step_up_operation_check CHECK (
    operation IN (
      'bg.treasury.recovery.propose',
      'bg.treasury.recovery.approve',
      'bg.treasury.recovery.execute',
      'bg.staff.access.propose',
      'bg.staff.access.approve',
      'bg.staff.access.execute',
      'globe.play.listing.approve',
      'globe.play.release.approve',
      'globe.play.distribution.revoke',
      'globe.play.listing.takedown',
      'globe.play.appeal.decide',
      'globe.play.review.enforce',
      'globe.play.review.appeal.decide',
      'globe.play.incident.manage'
    )
  );
