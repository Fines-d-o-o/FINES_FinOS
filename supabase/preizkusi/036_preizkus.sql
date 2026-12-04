-- PREIZKUS migracije 036 (NIČ SE NE SHRANI): zaženi v Supabase SQL Editorju PRED 036_servisni_racuni.sql.
-- Izvede celotno 036, izpiše kdo dobi katere aplikacije (napaka "MATRIKA" na koncu je namerna) in vse prekliče.
-- Vrstica: e-mail: aplikacije | fp_tab = tabele Production | stran_kos = stran Analiza kosovnic | kp_role | ureja = FinOS Administracija
-- =====================================================================
-- FIN:OS | 036: servisni računi - dostop do aplikacij odloča samo FIN:OS
--
-- Napaka: račun, ki ni povezan z zaposlenim (fos_zaposleni.id_uporabnika), je imel dostop do VSEH aplikacij
-- (fos_ima_dostop / fos_ima_aplikacijo: "ni zaposleni = kot prej"). Zato je npr. matej.ahlin@fines.si (zaposleni
-- brez povezanega računa, v FIN:OS brez aplikacij) v Production odprl kosovnice.
--
-- Odslej:
--  * zaposleni (račun povezan z zaposlenim)  -> samo aplikacije, vklopljene v FIN:OS (Zaposleni -> Dostopi)
--  * servisni račun (fos_servisni_racuni)    -> aplikacije s seznama; prazen seznam = vse (kot "vse pokljukano")
--  * vsi ostali računi                       -> NIČ (tudi nov račun, ustvarjen mimo FIN:OS)
--  Seznam servisnih računov ureja Super Admin v FIN:OS: Administracija -> Nastavitve -> Servisni računi.
--
-- Vse funkcije, ki so poznale pravilo "ni zaposleni = vse", gredo skozi eno funkcijo fos_ima_aplikacijo_za:
--   fos_ima_aplikacijo, fos_moje_aplikacije, fos_ima_dostop (RLS fos_dostop vseh tabel in košar), fos_ureja_fin_os,
--   fp_sync_uporabniki, wi_uporabniki_seznam.
-- Dodatno (obšle so RLS brez preverjanja aplikacije): fp_ima_stran, fp_moj_dostop, kp_role (kp_submit_test),
-- rbo_dnevnik_zapisi.
--
-- Podatki: servisni računi admin@, fines@, finesview@ (vse) in vijacni@ (samo Production); 14 računov zaposlenih,
-- ki niso bili povezani z zaposlenim, se poveže (po e-mailu ime.priimek@fines.si) - odslej zanje velja kljukanje v FIN:OS.
--
-- Zaženi PO 035. Idempotentno. Skupna baza: velja za vse Fines aplikacije hkrati.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Servisni računi
-- ---------------------------------------------------------------------
create table if not exists fos_servisni_racuni (
  id             bigint generated always as identity primary key,
  id_uporabnika  uuid not null references auth.users(id) on delete cascade,
  email          text not null,
  aplikacije     text[] not null default '{}',   -- kode fos_aplikacije; prazno = vse aplikacije
  opomba         text,
  visible        boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists fos_servisni_racuni_uq on fos_servisni_racuni (id_uporabnika) where visible;

drop trigger if exists fos_servisni_racuni_updated_at on fos_servisni_racuni;
create trigger fos_servisni_racuni_updated_at
  before update on fos_servisni_racuni for each row execute function fos_set_updated_at();

-- aplikacije servisnega računa: null = ni servisni (ali je povezan z zaposlenim - takrat veljajo kljukice zaposlenega)
create or replace function fos_servisni_aplikacije(p_uid uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select s.aplikacije
  from fos_servisni_racuni s
  where s.id_uporabnika = p_uid and s.visible
    and not exists (select 1 from fos_zaposleni z where z.id_uporabnika = p_uid)
  order by s.id
  limit 1;
$$;

-- ali ima račun vklopljeno aplikacijo (jedro pravila; samo za funkcije v bazi)
create or replace function fos_ima_aplikacijo_za(p_uid uuid, p_koda text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  z record;
  s text[];
begin
  if p_uid is null then
    return false;
  end if;
  select id, visible into z
  from fos_zaposleni where id_uporabnika = p_uid
  order by visible desc limit 1;
  if found then
    return z.visible and exists (
      select 1
      from ln_fos_zaposleni_aplikacije l
      join fos_aplikacije a on a.id = l.id_aplikacije and a.visible
      where l.id_zaposlenega = z.id and l.visible and a.koda = p_koda
    );
  end if;
  s := fos_servisni_aplikacije(p_uid);
  return s is not null
     and (cardinality(s) = 0 or p_koda = any (s))
     and exists (select 1 from fos_aplikacije a where a.koda = p_koda and a.visible);
end;
$$;

revoke all on function fos_servisni_aplikacije(uuid) from public, anon, authenticated;
revoke all on function fos_ima_aplikacijo_za(uuid, text) from public, anon, authenticated;

alter table fos_servisni_racuni enable row level security;
drop policy if exists fos_servisni_racuni_select on fos_servisni_racuni;
-- pisanje samo prek fos_servisni_nastavi
revoke all on fos_servisni_racuni from anon, public;
revoke insert, update, delete, truncate, references, trigger on fos_servisni_racuni from authenticated;
grant select on fos_servisni_racuni to authenticated;
revoke all on sequence fos_servisni_racuni_id_seq from anon, public;

-- ---------------------------------------------------------------------
-- 2. Preverjanje dostopa (FIN:OS)
-- ---------------------------------------------------------------------
create or replace function fos_ima_aplikacijo(p_koda text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fos_ima_aplikacijo_za(auth.uid(), p_koda);
$$;

-- kode vklopljenih aplikacij prijavljenega (nikoli null: račun brez dostopa = prazno)
create or replace function fos_moje_aplikacije()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select array(
    select a.koda from fos_aplikacije a
    where a.visible and fos_ima_aplikacijo_za(auth.uid(), a.koda)
    order by a.vrstni_red
  );
$$;

-- FIN:OS Administracija: Super Admin ali servisni račun z vsemi aplikacijami (prej: vsak račun brez zaposlenega)
create or replace function fos_ureja_fin_os()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fos_je_super_admin() or coalesce(cardinality(fos_servisni_aplikacije(auth.uid())) = 0, false);
$$;

create policy fos_servisni_racuni_select on fos_servisni_racuni for select to authenticated
  using ((select fos_ureja_fin_os()));

-- tabele in košare (omejevalna politika fos_dostop)
create or replace function fos_ima_dostop(p_ime text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  z record;
  s text[];
begin
  select id, visible into z
  from fos_zaposleni where id_uporabnika = auth.uid()
  order by visible desc limit 1;

  if not found then
    s := fos_servisni_aplikacije(auth.uid());
    if s is null then
      return false;  -- račun ni zaposleni in ni servisni: nima dostopa nikamor
    end if;
    if cardinality(s) = 0 then
      return true;   -- servisni račun z vsemi aplikacijami (fines@, admin@ ...)
    end if;
    -- servisni račun z izbranimi aplikacijami (npr. vijacni@ = samo Production): samo njihove tabele in košare
    return exists (
      select 1 from fos_aplikacije a
      where a.visible and a.koda = any (s)
        and (
          p_ime = any (a.kosare)
          or exists (select 1 from unnest(a.predpone) p where starts_with(p_ime, p) or starts_with(p_ime, 'ln_' || p))
        )
    );
  end if;
  if not z.visible then
    return false;
  end if;
  if starts_with(p_ime, 'fos_tv_') then
    -- FIN:TV: odloča stikalo; katalog komponent in objave Super Admin še bere (stanje objav v Production)
    return fos_ima_aplikacijo('tv') or (p_ime in ('fos_tv_viri', 'fos_tv_objave') and fos_je_super_admin());
  end if;
  if starts_with(p_ime, 'fos_') or starts_with(p_ime, 'ln_fos_') then
    -- FIN:ME: vsak zaposleni do svojih podatkov (vrstice in pisanje omejijo politike fos_finme_*)
    return fos_je_super_admin() or p_ime = any (fos_finme_tabele());
  end if;
  if starts_with(p_ime, 'fos-') and fos_je_super_admin()
     and not exists (select 1 from fos_aplikacije a where a.visible and p_ime = any (a.kosare)) then
    -- košara FIN:OS, ki ni v nobeni aplikaciji, je za Administracijo; sicer (fos-tv ...) odloča stikalo aplikacije
    return true;
  end if;

  return exists (
    select 1
    from ln_fos_zaposleni_aplikacije l
    join fos_aplikacije a on a.id = l.id_aplikacije and a.visible
    where l.id_zaposlenega = z.id and l.visible
      and (
        p_ime = any (a.kosare)
        or exists (select 1 from unnest(a.predpone) p where starts_with(p_ime, p) or starts_with(p_ime, 'ln_' || p))
      )
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Urejanje servisnih računov (FIN:OS -> Nastavitve -> Servisni računi)
-- ---------------------------------------------------------------------
-- vsi računi brez zaposlenega: servisni (s seznamom aplikacij) in tisti brez dostopa
create or replace function fos_servisni_seznam()
returns table (id_uporabnika uuid, email text, servisni boolean, aplikacije text[], opomba text, zadnja_prijava timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not fos_ureja_fin_os() then
    raise exception 'Ni dovoljenja.';
  end if;
  return query
    select u.id, u.email::text, s.id is not null, coalesce(s.aplikacije, '{}'::text[]), s.opomba, u.last_sign_in_at
    from auth.users u
    left join fos_servisni_racuni s on s.id_uporabnika = u.id and s.visible
    where u.email is not null and u.deleted_at is null and not u.is_anonymous
      and not exists (select 1 from fos_zaposleni z where z.id_uporabnika = u.id)
    order by u.email;
end;
$$;

create or replace function fos_servisni_nastavi(p_id_uporabnika uuid, p_vklop boolean, p_aplikacije text[], p_opomba text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_apl   text[] := coalesce(p_aplikacije, '{}');
begin
  if not fos_ureja_fin_os() then
    raise exception 'Ni dovoljenja.';
  end if;
  select email into v_email from auth.users where id = p_id_uporabnika;
  if v_email is null then
    raise exception 'Račun ne obstaja.';
  end if;
  if exists (select 1 from fos_zaposleni where id_uporabnika = p_id_uporabnika) then
    raise exception 'Račun % je povezan z zaposlenim - aplikacije se kljukajo na listu zaposlenega.', v_email;
  end if;
  if exists (select 1 from unnest(v_apl) k where not exists (select 1 from fos_aplikacije a where a.koda = k and a.visible)) then
    raise exception 'Neznana aplikacija.';
  end if;
  if p_id_uporabnika = auth.uid() and not fos_je_super_admin() and (not p_vklop or cardinality(v_apl) > 0) then
    raise exception 'Sebi ne moreš odvzeti dostopa - to naj naredi Super Admin.';
  end if;

  if not p_vklop then
    update fos_servisni_racuni set visible = false where id_uporabnika = p_id_uporabnika and visible;
  elsif exists (select 1 from fos_servisni_racuni where id_uporabnika = p_id_uporabnika and visible) then
    update fos_servisni_racuni set aplikacije = v_apl, opomba = nullif(trim(p_opomba), '')
    where id_uporabnika = p_id_uporabnika and visible;
  else
    insert into fos_servisni_racuni (id_uporabnika, email, aplikacije, opomba)
    values (p_id_uporabnika, v_email, v_apl, nullif(trim(p_opomba), ''));
  end if;
end;
$$;

revoke all on function fos_servisni_seznam(), fos_servisni_nastavi(uuid, boolean, text[], text) from public, anon;
grant execute on function fos_servisni_seznam(), fos_servisni_nastavi(uuid, boolean, text[], text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Aplikacije: funkcije, ki so poznale "ni zaposleni = vse" ali obšle RLS brez preverjanja aplikacije
-- ---------------------------------------------------------------------
-- Production: dostop do strani samo z vklopljeno aplikacijo (Super Admin z aplikacijo = vse strani)
create or replace function fp_ima_stran(p_href text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fos_ima_dostop('fp_uporabniki')
     and (
       fos_je_super_admin()
       or coalesce((select u.vse or p_href = any(u.strani) from fp_uporabniki u where u.user_id = auth.uid() and u.visible), false)
     );
$$;

create or replace function fp_moj_dostop()
returns fp_uporabniki
language plpgsql
security definer
set search_path = public
as $$
declare
  r fp_uporabniki;
begin
  if auth.uid() is null then
    raise exception 'Ni prijave.';
  end if;
  insert into fp_uporabniki (user_id, email, zadnji_obisk)
  values (auth.uid(), coalesce(auth.jwt() ->> 'email', ''), now())
  on conflict (user_id) do update set zadnji_obisk = now(), email = excluded.email
  returning * into r;
  -- samo v odgovoru, zapis v tabeli ostane nespremenjen
  if not fos_ima_dostop('fp_uporabniki') then
    r.vse := false;
    r.strani := '{}';
  elsif fos_je_super_admin() then
    r.vse := true;
  elsif not r.visible then
    r.vse := false;
    r.strani := '{}';
  end if;
  return r;
end;
$$;

create or replace function fp_sync_uporabniki()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dodanih integer;
begin
  if auth.uid() is null or not fos_ima_dostop('fp_uporabniki') or not fp_ima_stran('/podatki/nastavitve') then
    raise exception 'Ni dostopa do nastavitev.';
  end if;
  insert into fp_uporabniki (user_id, email)
  select u.id, u.email
  from auth.users u
  where u.email is not null and not u.is_anonymous and u.deleted_at is null
    and fos_ima_aplikacijo_za(u.id, 'fp')
  on conflict (user_id) do nothing;
  get diagnostics v_dodanih = row_count;
  return v_dodanih;
end;
$$;

-- Delovna navodila: stolpec "finos" po istem pravilu
create or replace function wi_uporabniki_seznam()
returns table(user_id uuid, email text, vse boolean, strani text[], zadnji_obisk timestamptz, finos boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not wi_ima_stran('/podatki/nastavitve') then
    raise exception 'Ni dostopa do nastavitev.';
  end if;
  insert into wi_uporabniki (user_id, email)
  select a.id, a.email from auth.users a where a.email is not null
  on conflict (user_id) do nothing;
  return query
    select u.user_id, u.email, u.vse, u.strani, u.zadnji_obisk, fos_ima_aplikacijo_za(u.user_id, 'wi')
    from wi_uporabniki u where u.visible order by u.email;
end;
$$;

-- Kontrolne točke: vloga samo z vklopljeno aplikacijo (kp_submit_test in politike gledajo kp_role)
create or replace function kp_role()
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select role from public.kp_uporabniki where id = auth.uid() and visible and public.fos_ima_aplikacijo('kp');
$$;

-- Rabljena oprema: ročni zapis v dnevnik samo z vklopljeno aplikacijo (triggerji strežnika brez prijave delajo kot prej)
create or replace function rbo_dnevnik_zapisi(p_id_oprema bigint, p_sklop text, p_besedilo text, p_spremembe jsonb default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
    if p_id_oprema is null or p_besedilo is null then return; end if;
    if auth.uid() is not null and not fos_ima_aplikacijo('rbo') then
      raise exception 'Ni dostopa do aplikacije Rabljena oprema.';
    end if;
    insert into public.rbo_dnevnik (id_oprema, uporabnik, sklop, besedilo, spremembe)
    values (p_id_oprema, nullif(auth.jwt() ->> 'email', ''), p_sklop, p_besedilo, p_spremembe);
end
$$;

-- ---------------------------------------------------------------------
-- 5. Podatki
-- ---------------------------------------------------------------------
insert into fos_servisni_racuni (id_uporabnika, email, aplikacije, opomba)
select u.id, u.email, v.aplikacije, v.opomba
from (values
  ('admin@fines.si',     '{}'::text[], 'Administratorski račun'),
  ('fines@fines.si',     '{}'::text[], 'Skupni račun Fines'),
  ('finesview@fines.si', '{}'::text[], 'Račun za ogled'),
  ('vijacni@fines.si',   '{fp}'::text[], 'Vijačni material v Production')
) v(email, aplikacije, opomba)
join auth.users u on lower(u.email) = v.email
where not exists (select 1 from fos_servisni_racuni s where s.id_uporabnika = u.id and s.visible);

-- računi zaposlenih, ki niso bili povezani z zaposlenim (FIN:OS: zaposleni -> Podatki -> Prijava v FIN:ME)
update fos_zaposleni z
set id_uporabnika = u.id,
    email = coalesce(z.email, u.email)
from (values
  (9, 'ana.muhic@fines.si'), (5, 'andrej.kranjc@fines.si'), (13, 'anze.lavtar@fines.si'), (14, 'anze.tanc@fines.si'),
  (6, 'darja.cesen@fines.si'), (3, 'darko.tome@fines.si'), (30, 'denis.kunstelj@fines.si'), (40, 'gregor.zupancic@fines.si'),
  (4, 'mark.rus@fines.si'), (17, 'matej.ahlin@fines.si'), (10, 'nik.avsec@fines.si'), (24, 'robi.juvan@fines.si'),
  (31, 'tomaz.lavrih@fines.si'), (39, 'uros.sraj@fines.si')
) v(id, email)
join auth.users u on lower(u.email) = v.email
where z.id = v.id
  and z.id_uporabnika is null
  and not exists (select 1 from fos_zaposleni x where x.id_uporabnika = u.id);



do $$
declare u record; r text := '';
begin
  for u in select id, email from auth.users where email is not null order by email loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.id, 'role', 'authenticated', 'email', u.email)::text, true);
    r := r || u.email || ': ' || coalesce(array_to_string(fos_moje_aplikacije(), ','), 'NULL')
         || ' | fp_tab=' || fos_ima_dostop('fp_uporabniki')::text
         || ' stran_kos=' || fp_ima_stran('/razvoj/kosovnice/analiza')::text
         || ' kp_role=' || coalesce(kp_role(), '-') || ' ureja=' || fos_ureja_fin_os()::text || E'\n';
  end loop;
  raise exception E'MATRIKA (namerna napaka - nič ni shranjeno)\n%', r;
end $$;
