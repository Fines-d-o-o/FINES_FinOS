-- =====================================================================
-- FIN:OS | 037: poraba AI / API (tokeni, cena) za vse aplikacije
--
-- API ključ (in z njim kredit) je skupen vsem aplikacijam, zato je dnevnik porabe en, v FIN:OS:
--   fos_ai_ponudniki   ponudnik (anthropic ...), tečaj USD -> EUR, povezava na stanje v konzoli
--   fos_ai_krediti     vplačani / promocijski krediti (znesek USD, veljavnost); »mesecno« = mesečni krediti plana
--                      (Max / Team: po povezavi organizacije pridejo sami vsak cikel, neporabljeni potečejo)
--   fos_ai_poraba      vsak klic: aplikacija, funkcija, model, tokeni, cena USD, uspeh / napaka, uporabnik
--
-- Ostanek kredita je OCENA: veljavni krediti minus zabeležena poraba vseh aplikacij od začetka veljavnih kreditov.
-- Točno stanje je samo v konzoli ponudnika (Anthropic nima API za stanje kredita).
--
-- Tabele so zaprte (RLS brez dovoljujočih politik); dostop samo prek funkcij spodaj:
--   fos_ai_zapisi(aplikacija, podatki)   zapis klica - prijavljen uporabnik z vklopljeno aplikacijo ali service_role
--   fos_ai_stanje(aplikacija, ponudnik)  stanje kredita + poraba aplikacije (30 dni) + zadnja napaka kredita
--   fos_ai_dnevnik(aplikacija, omejitev) zadnji klici aplikacije
--   fos_ai_dodaj_kredit(...)             nov kredit - samo Super Admin
-- Idempotentno. Zaženi PO 036_servisni_racuni.sql.
-- =====================================================================

create table if not exists fos_ai_ponudniki (
  ponudnik       text primary key,
  ime            text not null,
  tecaj_usd_eur  numeric(10, 4) not null default 0.86, -- ročno posodobi (Super Admin), uporablja se samo za prikaz v €
  konzola_url    text,
  updated_at     timestamptz not null default now()
);

insert into fos_ai_ponudniki (ponudnik, ime, konzola_url)
values ('anthropic', 'Anthropic (Claude API)', 'https://platform.claude.com/settings/billing')
on conflict (ponudnik) do nothing;

create table if not exists fos_ai_krediti (
  id            bigint generated always as identity primary key,
  ponudnik      text not null references fos_ai_ponudniki (ponudnik),
  znesek_usd    numeric(12, 2) not null check (znesek_usd > 0),
  veljavno_od   date not null default current_date,
  veljavno_do   date, -- null = brez roka
  ponavljanje   text not null default 'enkratno' check (ponavljanje in ('enkratno', 'mesecno')),
                -- mesecno: znesek velja vsak mesec od dneva v mesecu iz veljavno_od (začetek cikla plana)
  opis          text,
  vnesel        uuid default auth.uid(),
  created_at    timestamptz not null default now()
);

-- prvi kredit: mesečni API kredit plana Max (100 USD, prvič dodeljen 4. 12. 2026, poteče 25. 12. 2026):
-- vsak mesec nov kredit po plačilu plana, neporabljen poteče -> cikel od 25. v mesecu
insert into fos_ai_krediti (ponudnik, znesek_usd, veljavno_od, ponavljanje, opis)
select 'anthropic', 100, date '2026-11-25', 'mesecno', 'API credit (Max) - mesečni kredit plana, cikel od 25. v mesecu'
where not exists (select 1 from fos_ai_krediti where ponudnik = 'anthropic');

create table if not exists fos_ai_poraba (
  id               bigint generated always as identity primary key,
  cas              timestamptz not null default now(),
  ponudnik         text not null references fos_ai_ponudniki (ponudnik),
  aplikacija       text not null,          -- koda iz fos_aplikacije (rbo, wi ...)
  funkcija         text not null,          -- npr. sken-nalepke, ai-video
  model            text,
  uspeh            boolean not null,
  vhodni_tokeni    integer,
  izhodni_tokeni   integer,                -- vključno z razmišljanjem
  cache_branje     integer,
  cache_zapis      integer,
  cena_usd         numeric(12, 6) not null default 0, -- izračunana ob klicu po ceniku modela
  trajanje_ms      integer,
  napaka           text,
  napaka_status    integer,                -- HTTP status napake API
  napaka_tip       text,                   -- tip napake API (billing_error ...) ali 'ni_kredita'
  uporabnik        uuid default auth.uid(),
  email            text default (auth.jwt() ->> 'email'),
  podrobnosti      jsonb                   -- surova poraba (usage) iz odgovora
);

create index if not exists fos_ai_poraba_aplikacija_cas on fos_ai_poraba (aplikacija, cas desc);
create index if not exists fos_ai_poraba_ponudnik_cas on fos_ai_poraba (ponudnik, cas desc);

alter table fos_ai_ponudniki enable row level security;
alter table fos_ai_krediti enable row level security;
alter table fos_ai_poraba enable row level security;

-- ---------------------------------------------------------------------
-- Zapis klica
-- ---------------------------------------------------------------------
create or replace function fos_ai_zapisi(p_aplikacija text, p_podatki jsonb)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  if not (coalesce(auth.jwt() ->> 'role', '') = 'service_role' or fos_ima_aplikacijo(p_aplikacija)) then
    raise exception 'Ni dostopa do aplikacije %', p_aplikacija;
  end if;
  insert into fos_ai_poraba (
    ponudnik, aplikacija, funkcija, model, uspeh, vhodni_tokeni, izhodni_tokeni, cache_branje, cache_zapis,
    cena_usd, trajanje_ms, napaka, napaka_status, napaka_tip, podrobnosti
  ) values (
    coalesce(p_podatki ->> 'ponudnik', 'anthropic'),
    p_aplikacija,
    coalesce(p_podatki ->> 'funkcija', 'neznano'),
    p_podatki ->> 'model',
    coalesce((p_podatki ->> 'uspeh')::boolean, false),
    (p_podatki ->> 'vhodni_tokeni')::integer,
    (p_podatki ->> 'izhodni_tokeni')::integer,
    (p_podatki ->> 'cache_branje')::integer,
    (p_podatki ->> 'cache_zapis')::integer,
    coalesce((p_podatki ->> 'cena_usd')::numeric, 0),
    (p_podatki ->> 'trajanje_ms')::integer,
    left(p_podatki ->> 'napaka', 1000),
    (p_podatki ->> 'napaka_status')::integer,
    p_podatki ->> 'napaka_tip',
    p_podatki -> 'podrobnosti'
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Stanje: kredit (vse aplikacije) + poraba te aplikacije
-- ---------------------------------------------------------------------
create or replace function fos_ai_stanje(p_aplikacija text, p_ponudnik text default 'anthropic')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_kredit numeric;
  v_od date;
  v_poraba numeric;
  v_rezultat jsonb;
begin
  if not fos_ima_aplikacijo(p_aplikacija) then
    raise exception 'Ni dostopa do aplikacije %', p_aplikacija;
  end if;

  -- veljavni krediti; mesečni velja od začetka tekočega cikla (isti dan v mesecu kot veljavno_od)
  with veljavni as (
    select znesek_usd,
      case when ponavljanje = 'mesecno' then (
        select max(d)::date from (
          select (date_trunc('month', current_date) - make_interval(months => m)
                  + make_interval(days => least(extract(day from veljavno_od)::int,
                      extract(day from (date_trunc('month', current_date) - make_interval(months => m - 1) - interval '1 day'))::int) - 1)) as d
          from generate_series(0, 1) m
        ) c where d <= current_date
      ) else veljavno_od end as od
    from fos_ai_krediti
    where ponudnik = p_ponudnik and veljavno_od <= current_date and (veljavno_do is null or veljavno_do >= current_date)
  )
  select coalesce(sum(znesek_usd), 0), min(od) into v_kredit, v_od from veljavni;

  select coalesce(sum(cena_usd), 0) into v_poraba
  from fos_ai_poraba
  where ponudnik = p_ponudnik and v_od is not null and cas >= v_od;

  select jsonb_build_object(
    'ponudnik', p.ponudnik,
    'ime', p.ime,
    'konzola_url', p.konzola_url,
    'tecaj_usd_eur', p.tecaj_usd_eur,
    'kredit_usd', v_kredit,
    'kredit_od', v_od,
    'kredit_do', (select min(veljavno_do) from fos_ai_krediti k where k.ponudnik = p_ponudnik
                  and k.veljavno_do >= current_date and k.veljavno_od <= current_date),
    'porabljeno_usd', v_poraba,
    'ostanek_usd', v_kredit - v_poraba,
    'aplikacija_30d_usd', (select coalesce(sum(cena_usd), 0) from fos_ai_poraba
                           where ponudnik = p_ponudnik and aplikacija = p_aplikacija and cas > now() - interval '30 days'),
    'aplikacija_30d_klici', (select count(*) from fos_ai_poraba
                             where ponudnik = p_ponudnik and aplikacija = p_aplikacija and cas > now() - interval '30 days'),
    'zadnji_uspeh', (select max(cas) from fos_ai_poraba where ponudnik = p_ponudnik and uspeh),
    'zadnja_napaka_kredita', (select max(cas) from fos_ai_poraba
                              where ponudnik = p_ponudnik and not uspeh and napaka_tip = 'ni_kredita')
  ) into v_rezultat
  from fos_ai_ponudniki p
  where p.ponudnik = p_ponudnik;

  return v_rezultat;
end;
$$;

-- ---------------------------------------------------------------------
-- Dnevnik klicev aplikacije
-- ---------------------------------------------------------------------
create or replace function fos_ai_dnevnik(p_aplikacija text, p_omejitev integer default 100)
returns setof fos_ai_poraba
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not fos_ima_aplikacijo(p_aplikacija) then
    raise exception 'Ni dostopa do aplikacije %', p_aplikacija;
  end if;
  return query
    select * from fos_ai_poraba
    where aplikacija = p_aplikacija
    order by cas desc
    limit least(greatest(p_omejitev, 1), 500);
end;
$$;

-- ---------------------------------------------------------------------
-- Nov kredit (Super Admin)
-- ---------------------------------------------------------------------
create or replace function fos_ai_dodaj_kredit(
  p_znesek_usd numeric, p_veljavno_od date, p_veljavno_do date, p_opis text,
  p_ponavljanje text default 'enkratno', p_ponudnik text default 'anthropic'
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  if not fos_je_super_admin() then
    raise exception 'Kredit lahko doda samo Super Admin.';
  end if;
  insert into fos_ai_krediti (ponudnik, znesek_usd, veljavno_od, veljavno_do, ponavljanje, opis)
  values (p_ponudnik, p_znesek_usd, coalesce(p_veljavno_od, current_date), p_veljavno_do, p_ponavljanje, p_opis)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function fos_ai_zapisi(text, jsonb) from public, anon;
revoke all on function fos_ai_stanje(text, text) from public, anon;
revoke all on function fos_ai_dnevnik(text, integer) from public, anon;
revoke all on function fos_ai_dodaj_kredit(numeric, date, date, text, text, text) from public, anon;
grant execute on function fos_ai_zapisi(text, jsonb) to authenticated, service_role;
grant execute on function fos_ai_stanje(text, text) to authenticated;
grant execute on function fos_ai_dnevnik(text, integer) to authenticated;
grant execute on function fos_ai_dodaj_kredit(numeric, date, date, text, text, text) to authenticated;
