-- Inscription Trophy 20 selon la charte : identification, cotisation annuelle, certificat medical.
-- A executer une fois dans le SQL Editor Supabase (apres schema.sql et schema-trophyrec.sql).
-- Le script peut etre relance sans risque.

-- 1. Lieu du Trophy 20
update trophyrec_editions
set label = 'Boxing Center Trophy 20', venue = 'Boxing Center, Portet-sur-Garonne'
where id = 't20';

-- 2. Fiche TrophyRec : date de naissance, cotisation de la saison, certificat medical
alter table trophyrec_fighters add column if not exists birthdate date;
alter table trophyrec_fighters add column if not exists cotisation_season text;      -- ex. 2026-2027 (septembre a aout)
alter table trophyrec_fighters add column if not exists cotisation_paid_at timestamptz;
alter table trophyrec_fighters add column if not exists cotisation_order text;       -- numero de commande boutique
alter table trophyrec_fighters add column if not exists certificat_path text;        -- chemin dans le stockage prive
alter table trophyrec_fighters add column if not exists certificat_name text;
alter table trophyrec_fighters add column if not exists certificat_at timestamptz;
create index if not exists trophyrec_fighters_birthdate_idx on trophyrec_fighters (birthdate);

-- Ces colonnes restent privees : aucune lecture ni ecriture par le site public (anon / authenticated).
-- Les droits par colonne poses dans schema-trophyrec.sql ne les incluent pas, rien a ajouter.

-- 3. Paiements de cotisation en attente (lecture et ecriture par le serveur uniquement)
create table if not exists trophy_cotisation_payments (
  order_id text primary key,
  access_token text not null,
  prenom text not null,
  nom text not null,
  birthdate date not null,
  email text not null,
  telephone text,
  fighter_id text,
  status text not null default 'pending',  -- pending | paid
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists trophy_cotisation_payments_identity_idx on trophy_cotisation_payments (birthdate);
alter table trophy_cotisation_payments enable row level security;
revoke all on trophy_cotisation_payments from anon, authenticated;

-- 4. Reprise des cotisations payees avant la mise a jour (inscriptions Trophy 20 « paid_50 »)
update trophyrec_fighters f
set cotisation_season = '2026-2027',
    cotisation_paid_at = coalesce(f.cotisation_paid_at, now())
from registrations r
where f.cotisation_season is null
  and r.edition = 't20'
  and (r."licenceGate" = 'paid_50' or r."engagementLicence" = true)
  and (f.registration_id = r.id or lower(f.email) = lower(r.email));

update trophyrec_fighters
set cotisation_season = '2026-2027', cotisation_paid_at = coalesce(cotisation_paid_at, now())
where cotisation_season is null and licence_gate = 'paid_50';

-- Date de naissance reprise des inscriptions pour les fiches existantes
update trophyrec_fighters f
set birthdate = r."dateNaissance"::date
from registrations r
where f.birthdate is null
  and r."dateNaissance" ~ '^\d{4}-\d{2}-\d{2}$'
  and (f.registration_id = r.id or lower(f.email) = lower(r.email));

-- 5. Stockage prive des certificats medicaux (aucun acces public : lien temporaire genere pour l'equipe)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('certificats', 'certificats', false, 3145728,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
-- Pas de policy sur storage.objects pour ce bucket : seul le serveur (service role) lit et ecrit.
