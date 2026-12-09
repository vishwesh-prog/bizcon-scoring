-- BizCon 2026 scoring: run once in Supabase SQL editor.
create table settings (
  id int primary key default 1 check (id = 1),
  admin_pin text not null default '0000',
  audience_vote boolean not null default false,
  banner text not null default 'BizCon 2026',
  instruction text not null default 'This round is closed. Please wait for the next instruction.'
);
insert into settings default values on conflict do nothing;

create table rounds (
  id int primary key,
  name text not null,
  status text not null default 'closed' check (status in ('open','closed')),
  shortlist_n int not null default 10
);
insert into rounds values (1,'Brand video','closed',10),(2,'Problem-solving pitch','closed',10),(3,'Shark Tank pitch','closed',3) on conflict do nothing;

create table teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  brand text,
  pitch text,
  extra jsonb not null default '{}',
  max_round int not null default 1,   -- highest round the team is in
  tie_pri int                         -- admin's manual tie decision (lower ranks first)
);

create table judges (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pin text not null unique check (pin ~ '^[0-9]{4}$'),
  round int not null references rounds(id),
  panel text not null default 'A',
  team_ids uuid[] not null default '{}',
  current_team uuid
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

-- Live updates
alter publication supabase_realtime add table settings, rounds, teams, judges, scores, penalties, audience;

-- Access is PIN-only by design, so the anon key reads and writes these tables.
alter table settings disable row level security;
alter table rounds disable row level security;
alter table teams disable row level security;
alter table judges disable row level security;
alter table scores disable row level security;
alter table penalties disable row level security;
alter table audience disable row level security;
