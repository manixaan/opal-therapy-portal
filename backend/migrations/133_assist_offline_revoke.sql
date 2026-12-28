-- 133 — An account that loses access loses its offline Macs for good.
-- Suspending someone and reinstating them before their Mac next connected used
-- to leave its link, and its copy of chats, in place. Accounts are changed from
-- several places, so the rule lives here. Fires only on these three columns,
-- and only when the account stops being one that may use Assist.
CREATE OR REPLACE FUNCTION assist_offline_revoke() RETURNS trigger AS $$
BEGIN
  UPDATE assist_offline_devices SET revoked_at = NOW() WHERE user_id = NEW.id AND revoked_at IS NULL;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_assist_offline_revoke ON users;
CREATE TRIGGER users_assist_offline_revoke
  AFTER UPDATE OF account_status, is_active, role ON users
  FOR EACH ROW
  WHEN (NEW.is_active IS FALSE OR COALESCE(NEW.account_status, 'active') <> 'active' OR NEW.role IN ('read_only', 'pre_employee'))
  EXECUTE FUNCTION assist_offline_revoke();
