-- Surprisal Live Kit: per-room floating mascot (idle / tap GIFs) and reusable templates, plus the public Storage bucket
-- that holds the files. RLS is on with no policies on the tables: only the server functions (/api/mascot) read and
-- write them with the service_role key. The bucket is public-read because the phones load the GIFs straight from it.

create table if not exists public.room_mascots (
  room_code text primary key,
  idle_url text,
  tap_url text,
  updated_at timestamptz default now()
);

create table if not exists public.mascot_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  idle_url text,
  tap_url text,
  created_at timestamptz default now()
);

alter table public.room_mascots enable row level security;
alter table public.mascot_templates enable row level security;

grant select, insert, update, delete on public.room_mascots to service_role;
grant select, insert, update, delete on public.mascot_templates to service_role;

comment on table public.room_mascots is 'Floating mascot for one room code. Files live in the room-mascots bucket under <room_code>/.';
comment on table public.mascot_templates is 'Reusable mascot GIF pairs. Files are copied into templates/<id>/ so a template outlives the room it came from.';

-- The public bucket for mascot images. Files are uploaded by /api/mascot into <room_code>/idle-<timestamp>.gif and
-- <room_code>/tap-<timestamp>.gif; templates use templates/<template id>/.
insert into storage.buckets (id, name, public)
values ('room-mascots', 'room-mascots', true)
on conflict (id) do update set public = true;

-- Public read for that bucket only. Uploads and deletes go through the service_role key (which bypasses RLS).
drop policy if exists "room-mascots public read" on storage.objects;
create policy "room-mascots public read" on storage.objects
  for select
  using (bucket_id = 'room-mascots');

notify pgrst, 'reload schema';
