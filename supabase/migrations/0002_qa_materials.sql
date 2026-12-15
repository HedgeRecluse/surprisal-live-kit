-- Surprisal Live Kit: learning materials shown on the phone's Q&A slide, read by /api/media.
-- Safe to run twice: the table is created only if missing, and the two seed rows have fixed ids so a re-run keeps
-- whatever edits you made to them.
--
-- RLS is on with no policies, like the tables in 0001: browsers read the list through /api/media (the function uses
-- the service_role key), never with the anon key.

create table if not exists public.qa_materials (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  type text not null check (type in ('iframe', 'mp4', 'image', 'pdf', 'external')),
  url text not null,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz default now()
);

alter table public.qa_materials enable row level security;

-- Seed rows. `on conflict (id) do nothing` makes this idempotent.
insert into public.qa_materials (id, title, type, url, sort_order, active) values
  ('4f1c2a7e-9b3d-4c6a-8e5f-1a2b3c4d5e01',
   'B站：人工智能是否应该具有法律人格',
   'iframe',
   'https://player.bilibili.com/player.html?bvid=BV1uP411Z7oy&page=1&high_quality=1&danmaku=0',
   10, true),
  ('4f1c2a7e-9b3d-4c6a-8e5f-1a2b3c4d5e02',
   '辛顿：我们要培养AI的母性',
   'iframe',
   'https://www.cbc.ca/lite/story/9.7094116',
   20, true)
on conflict (id) do nothing;

comment on table public.qa_materials is 'Learning materials shown on the phone Q&A slide. Read by /api/media.';

-- PostgREST caches the schema: make the new table visible to /api/media without a restart.
notify pgrst, 'reload schema';
