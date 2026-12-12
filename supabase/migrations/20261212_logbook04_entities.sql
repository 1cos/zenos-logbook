-- Logbook 1.4 (12/12/2026): corrections for the names found in entries (aliases, hide). The names themselves are NOT stored: they are found in the text.
-- ROLLBACK: drop table if exists public.logbook_entities;
create table public.logbook_entities(
  key text primary key,                 -- 'name:greg' | 'eq:axis oven' | 'date:dec 31'
  name text not null,
  kind text not null check (kind in ('name','eq','date')),
  aliases text[] not null default '{}',
  hidden boolean not null default false,
  updated_by int references public.logbook_people(id),
  updated_at timestamptz not null default now()
);
alter table public.logbook_entities enable row level security;
revoke all on public.logbook_entities from anon, authenticated;
grant select, insert, update on public.logbook_entities to service_role;   -- the Logbook server only; no delete
-- proposed starting corrections (Max 12/12: Greg = refrigeration technician, Rico = electrician); anyone can change them later
insert into public.logbook_entities(key,name,kind,aliases) values
 ('name:greg','Greg','name','{"refrigeration guy","refrigeration tech","fridge guy"}'),
 ('name:rico','Rico','name','{"electrician"}');
