-- 06 (1.5/1.6): the register also records comments written by T.E.C. (kind = 'entry' | 'comment').
-- RECONSTRUCTED 13/12/2026 from the live database. Idempotent.
alter table public.logbook_tec_log add column if not exists kind text not null default 'entry';
-- ROLLBACK: alter table public.logbook_tec_log drop column if exists kind;  (T.E.C. would then no longer tell comments from notes)
