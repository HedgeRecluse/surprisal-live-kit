-- Surprisal Live Kit: learning links bound to one live room (the 4-letter session code).
-- Read and written only by the server functions (/api/media) with the service_role key: RLS is on with no policies.
-- The older global public.qa_materials (0002) is kept but is no longer the source of what a room shows.

create table if not exists public.room_learning_links (
  id uuid primary key default gen_random_uuid(),
  room_code text not null,
  title text not null,
  type text not null check (type in ('iframe', 'mp4', 'image', 'pdf', 'external')),
  url text not null,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz default now()
);

create index if not exists room_learning_links_room on public.room_learning_links (room_code, sort_order, created_at);

alter table public.room_learning_links enable row level security;

grant select, insert, update, delete on public.room_learning_links to service_role;

comment on table public.room_learning_links is 'Learning materials shown on the phone for one room code. Read/written by /api/media. For type=image, url may hold several images separated by |.';

notify pgrst, 'reload schema';
