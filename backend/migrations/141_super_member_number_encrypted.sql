-- 141 — The super member number is encrypted at rest, like the BSB, account
-- number and TFN beside it.
--
-- super_member_number_encrypted  ciphertext from onboarding-crypto.js.
-- super_member_number_masked     '••••1234': the only form a screen may show.
--
-- super_member_number (034) is retired: nothing writes to it any more. Values
-- already there cannot be encrypted from SQL (the key belongs to the app), so
-- they stay readable until scripts/backfill-super-member-numbers.js has
-- encrypted each one, checked it by decrypting it, and cleared the plain copy.

ALTER TABLE payroll_profiles ADD COLUMN IF NOT EXISTS super_member_number_encrypted TEXT;
ALTER TABLE payroll_profiles ADD COLUMN IF NOT EXISTS super_member_number_masked    VARCHAR(12);
