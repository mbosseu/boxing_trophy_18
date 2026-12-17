-- TrophyRec classement : niveau de chaque combattant sur le combat, et places forcees par l'admin.
-- A executer dans le SQL Editor Supabase du Trophy.

alter table trophyrec_bouts add column if not exists niveau_a text; -- Débutant | Intermédiaire
alter table trophyrec_bouts add column if not exists niveau_b text;

create table if not exists trophyrec_rank_overrides (
  id uuid primary key default gen_random_uuid(),
  fighter_id text not null references trophyrec_fighters(id),
  discipline text not null,
  sexe text not null,
  categorie_poids text,   -- categorie imposee (vide = poids du dernier combat)
  position integer,       -- place imposee dans la categorie (vide = calcul automatique)
  updated_at timestamptz not null default now(),
  updated_by text,
  deleted_at timestamptz
);

create unique index if not exists trophyrec_rank_overrides_one
  on trophyrec_rank_overrides (fighter_id, discipline, sexe) where deleted_at is null;

alter table trophyrec_rank_overrides enable row level security;
drop policy if exists "rank overrides lecture" on trophyrec_rank_overrides;
create policy "rank overrides lecture" on trophyrec_rank_overrides for select using (deleted_at is null);
grant select on trophyrec_rank_overrides to anon, authenticated;
