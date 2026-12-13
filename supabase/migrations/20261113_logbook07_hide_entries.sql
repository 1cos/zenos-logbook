-- 07 (1.6, Max 13/11): T.E.C. can HIDE (never delete) a note it wrote. hidden_by says who hid it.
-- RECONSTRUCTED 13/12/2026 from the live database. Idempotent.
alter table public.logbook_entries add column if not exists hidden_at timestamptz;
alter table public.logbook_entries add column if not exists hidden_by text;
-- ROLLBACK: alter table public.logbook_entries drop column if exists hidden_by, drop column if exists hidden_at;  (hidden notes would reappear in the app)
