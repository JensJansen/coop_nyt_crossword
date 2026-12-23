-- Coop crossword database. Run once: Supabase Dashboard -> SQL Editor -> paste -> Run.
-- Tables are closed to the public API (RLS on, no policies); the page only calls the functions
-- below, which broadcast every change on the realtime channel 'room:<code>:<date>'.
-- ponytail: no accounts; the group code is the only secret and a player's name is their identity.

create table if not exists rooms (
  code text not null,
  date date not null,
  players jsonb not null default '{}',   -- {name: color index 0-3}, in join order
  active_ms bigint not null default 0,   -- solve timer: time between edits, gaps capped at 5 min
  last_edit timestamptz,
  primary key (code, date)
);

create table if not exists cells (
  code text not null,
  date date not null,
  idx int not null check (idx between 0 and 999),
  letter text not null default '',
  mark text not null default '',         -- '' | 'x' checked wrong | 'r' revealed | 'p' pencilled guess
  author text not null default '',       -- player name
  primary key (code, date, idx)
);

create table if not exists notes (       -- one note per player per clue
  code text not null,
  date date not null,
  clue int not null check (clue between 0 and 999),
  author text not null,
  text text not null,
  primary key (code, date, clue, author)
);

alter table rooms enable row level security;
alter table notes enable row level security;
alter table cells enable row level security;

-- Join a room (created on first join). Max 4 players per room. Returns the whole room state.
create or replace function join_room(p_code text, p_date date, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  n text := left(trim(p_name), 12);
  r rooms;
begin
  if p_code !~ '^[a-z0-9-]{4,40}$' or n = '' then raise exception 'bad code or name'; end if;
  insert into rooms (code, date) values (p_code, p_date) on conflict do nothing;
  select * into r from rooms where code = p_code and date = p_date for update;
  if r.players -> n is null then
    if (select count(*) from jsonb_object_keys(r.players)) >= 4 then raise exception 'room full'; end if;
    r.players := r.players || jsonb_build_object(n, (select count(*) from jsonb_object_keys(r.players)));
    update rooms set players = r.players where code = p_code and date = p_date;
    perform realtime.send(jsonb_build_object('players', r.players), 'players', 'room:' || p_code || ':' || p_date, false);
  end if;
  return jsonb_build_object(
    'players', r.players,
    'active_ms', r.active_ms,
    'last_edit', r.last_edit,
    'cells', coalesce((select jsonb_agg(jsonb_build_array(idx, letter, mark, author))
                       from cells where code = p_code and date = p_date), '[]'),
    'notes', coalesce((select jsonb_agg(jsonb_build_array(clue, author, text))
                       from notes where code = p_code and date = p_date), '[]'));
end $$;

-- Write letters/marks: p_cells = [{"i": 0, "l": "A", "m": ""}, ...]. Last write wins per cell.
create or replace function put_cells(p_code text, p_date date, p_name text, p_cells jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if jsonb_array_length(p_cells) > 500 then raise exception 'too many cells'; end if;
  update rooms set
    active_ms = active_ms + least(coalesce(extract(epoch from now() - last_edit) * 1000, 0), 300000)::bigint,
    last_edit = now()
  where code = p_code and date = p_date and players -> p_name is not null;
  if not found then raise exception 'join the room first'; end if;
  insert into cells (code, date, idx, letter, mark, author)
    select p_code, p_date, (e ->> 'i')::int, left(coalesce(e ->> 'l', ''), 10), left(coalesce(e ->> 'm', ''), 1), p_name
    from jsonb_array_elements(p_cells) e
  on conflict (code, date, idx) do update set letter = excluded.letter, mark = excluded.mark, author = excluded.author;
  perform realtime.send(jsonb_build_object('by', p_name, 'cells', p_cells), 'cells', 'room:' || p_code || ':' || p_date, false);
end $$;

-- Set (or, with blank text, delete) the caller's note on clue p_clue. Broadcast as event 'note'.
create or replace function put_note(p_code text, p_date date, p_name text, p_clue int, p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare t text := left(trim(coalesce(p_text, '')), 140);
begin
  perform 1 from rooms where code = p_code and date = p_date and players -> p_name is not null;
  if not found then raise exception 'join the room first'; end if;
  if t = '' then
    delete from notes where code = p_code and date = p_date and clue = p_clue and author = p_name;
  else
    insert into notes (code, date, clue, author, text) values (p_code, p_date, p_clue, p_name, t)
    on conflict (code, date, clue, author) do update set text = excluded.text;
  end if;
  perform realtime.send(jsonb_build_object('by', p_name, 'clue', p_clue, 'text', t), 'note', 'room:' || p_code || ':' || p_date, false);
end $$;
