-- 099: mark a report block as requested by the NDIA.
-- Such a report bills under the NDIA-requested-report claim type
-- (15_617_0128_1_3_RR) instead of non-face-to-face (_NF). A row present = requested.
CREATE TABLE IF NOT EXISTS calendar_event_ndia_report (
  event_id        UUID PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  organisation_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  set_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  set_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_calendar_event_ndia_report_org ON calendar_event_ndia_report (organisation_id);
