-- Logbook: più foto per voce (proposta 16/12/2026). La prima foto resta in logbook_entries.photo_path (niente cambia per le voci esistenti);
-- dalla seconda in poi stanno qui. Permessi espliciti: solo il servizio (service_role), RLS attiva, nessun accesso pubblico.
create table if not exists public.logbook_entry_photos (
  id bigserial primary key,
  entry_id uuid not null references public.logbook_entries(id) on delete cascade,
  path text not null,
  by_person int,
  created_at timestamptz not null default now()
);
create index if not exists logbook_entry_photos_entry_ix on public.logbook_entry_photos (entry_id, id);
alter table public.logbook_entry_photos enable row level security;
revoke all on public.logbook_entry_photos from anon, authenticated, public;
grant select, insert, delete on public.logbook_entry_photos to service_role;
grant usage, select on sequence public.logbook_entry_photos_id_seq to service_role;
