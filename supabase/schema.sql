-- BizCon 2026 scoring (panel-based). Run once in the Supabase SQL editor on a fresh project.
create table settings (
  id int primary key default 1 check (id = 1),
  audience_vote boolean not null default false,
  banner text not null default 'BizCon 2026',
  instruction text not null default 'This round is closed. Please wait for the next instruction.'
);
insert into settings default values on conflict do nothing;

-- The admin PIN lives in a private table the browser key cannot read; login happens through functions.
create table admin_secret (id int primary key default 1 check (id = 1), pin text not null check (pin ~ '^[0-9]{4}$'));
insert into admin_secret (id, pin) values (1, '0000') on conflict do nothing;
alter table admin_secret enable row level security;
revoke all on admin_secret from anon, authenticated;

create table rounds (
  id int primary key,
  name text not null,
  status text not null default 'closed' check (status in ('open','closed')),
  shortlist_n int not null default 10
);
insert into rounds values (1,'Brand video','closed',10),(2,'Problem-solving pitch','closed',10),(3,'Shark Tank pitch','closed',3) on conflict do nothing;

create table teams (
  id uuid primary key default gen_random_uuid(),
  name text not null, brand text, pitch text,
  extra jsonb not null default '{}',
  max_round int not null default 1,   -- highest round the team is in
  tie_pri int                         -- admin's manual tie decision (lower ranks first)
);

-- A panel is a group of judges who score the same teams. The admin pushes teams to the panel.
create table panels (
  id uuid primary key default gen_random_uuid(),
  round int not null references rounds(id),
  name text not null,
  team_ids uuid[] not null default '{}',
  current_team uuid                    -- the team on every judge's screen in this panel
);

create table judges (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pin text not null unique check (pin ~ '^[0-9]{4}$'),
  round int not null references rounds(id),
  panel_id uuid references panels(id) on delete cascade,
  recused uuid[] not null default '{}'  -- teams this judge must not score (conflict of interest)
);

create table scores (
  id bigint generated always as identity unique,
  judge_id uuid not null references judges(id) on delete cascade,
  team_id uuid not null references teams(id) on delete cascade,
  criterion text not null,
  pct numeric not null check (pct between 0 and 100),
  marks numeric not null,
  updated_at timestamptz not null default now(),
  primary key (judge_id, team_id, criterion)
);
create table penalties (team_id uuid primary key references teams(id) on delete cascade, amount numeric not null default 0);
create table audience (team_id uuid primary key references teams(id) on delete cascade, score numeric not null check (score between 0 and 10));

create or replace function login(p_pin text) returns json
language sql security definer set search_path = public as $$
  select case
    when exists (select 1 from admin_secret where pin = p_pin) then json_build_object('role','admin','default_pin', p_pin = '0000')
    else (select json_build_object('role','judge','id',id) from judges where pin = p_pin limit 1)
  end;
$$;
create or replace function change_admin_pin(p_old text, p_new text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from admin_secret where pin = p_old) then return 'wrong_current_pin'; end if;
  if p_new !~ '^[0-9]{4}$' then return 'invalid_pin'; end if;
  if exists (select 1 from judges where pin = p_new) then return 'pin_in_use'; end if;
  update admin_secret set pin = p_new;
  return 'ok';
end $$;
grant execute on function login(text), change_admin_pin(text, text) to anon, authenticated;

create or replace function judges_pin_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from admin_secret where pin = new.pin) then raise exception 'That PIN is reserved. Choose another.'; end if;
  return new;
end $$;
create trigger judges_pin_guard before insert or update of pin on judges for each row execute function judges_pin_guard();

create index scores_team_idx on scores (team_id);
create index judges_panel_idx on judges (panel_id);
create index panels_round_idx on panels (round);

alter publication supabase_realtime add table settings, rounds, teams, panels, judges, scores, penalties, audience;
alter table settings disable row level security;
alter table rounds disable row level security;
alter table teams disable row level security;
alter table panels disable row level security;
alter table judges disable row level security;
alter table scores disable row level security;
alter table penalties disable row level security;
alter table audience disable row level security;
grant all on all tables in schema public to anon, authenticated;
revoke all on admin_secret from anon, authenticated;
