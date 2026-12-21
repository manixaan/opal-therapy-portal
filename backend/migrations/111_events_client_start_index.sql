-- 111 — find a client's most recent session quickly (owner, 6 Dec 2026).
--
-- Needs attention items about a client (payer, NDIS number, address, MMM zone)
-- now lead to the client's most recent session on the calendar
-- (billing/billing-issues.js ISSUE_EVENT_JOIN), looked up per item.

CREATE INDEX IF NOT EXISTS idx_events_client_start ON events (client_id, start_time DESC);
