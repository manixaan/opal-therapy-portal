-- 134: plan managers already in Invoicing can be proposed as referral contacts.
--
-- Adds one source, 'payer_directory' (billing_payers, PLAN_MANAGER rows only),
-- to the two lists of allowed sources from migration 130. Nothing is copied
-- here: rows are queued for review when somebody asks, and Invoicing is only
-- ever read. 132 and 133 are taken by the offline-chat branch.

ALTER TABLE referral_candidates DROP CONSTRAINT IF EXISTS referral_candidates_origin_check;
ALTER TABLE referral_candidates ADD CONSTRAINT referral_candidates_origin_check
  CHECK (origin IN ('discovery', 'waitlist', 'waitlist_import', 'list_import', 'splose', 'payer_directory'));

ALTER TABLE referral_profile_sources DROP CONSTRAINT IF EXISTS referral_profile_sources_origin_check;
ALTER TABLE referral_profile_sources ADD CONSTRAINT referral_profile_sources_origin_check
  CHECK (origin IN ('manual', 'discovery', 'waitlist', 'waitlist_import', 'list_import', 'splose', 'payer_directory'));
