-- =====================================================================
-- FIN:OS | 034: FIN:TV odloča stikalo v Dostopih; Super Admin ob dodelitvi dobi vse aplikacije
--
-- Napaka: stikalo FIN:TV (zaposleni -> Dostopi) ni imelo učinka - tabele fos_tv_*, funkcije zaslonov in (od 024) košare
-- so gledale samo Super Admina. Zato je Super Admin z izklopljenim FIN:TV vse videl in urejal.
--
-- Odslej:
--  * FIN:TV (zasloni, okna, seznami, ukazi, datoteke) sme, kdor ima vklopljeno aplikacijo FIN:TV - tudi brez Super Admina.
--    Super Admin brez stikala NE (lahko si ga za test izklopi in spet vklopi). Račun brez zaposlenega dela kot prej.
--  * Ob dodelitvi Super Admina se vklopijo VSE aplikacije; nova aplikacija se vklopi vsem Super Adminom.
--    Ob odvzemu Super Admina aplikacije ostanejo.
--  * Objave iz Production (fos_tv_objavi ...) se ne spremenijo: fos_tv_viri / fos_tv_objave Super Admin še naprej BERE.
--
-- Idempotentno: obstoječim Super Adminom se aplikacije vklopijo samo ob PRVEM zagonu. Zaženi PO 033.
-- =====================================================================

begin;

-- 1. obstoječi Super Admini dobijo vse aplikacije (samo prvič, ko fos_ima_aplikacijo še ni)
do $$
begin
  if to_regprocedure('public.fos_ima_aplikacijo(text)') is null then
    insert into ln_fos_zaposleni_aplikacije (id_zaposlenega, id_aplikacije)
    select l.id_zaposlenega, a.id
    from ln_fos_zaposleni_funkcije l
    join fos_funkcije f on f.id = l.id_funkcije and f.koda = 'super_admin'
    cross join fos_aplikacije a
    where l.visible and a.visible
    on conflict do nothing;
  end if;
end;
$$;

-- 2. ali ima prijavljen uporabnik vklopljeno aplikacijo (račun brez zaposlenega = da, skrit zaposleni = ne)
create or replace function fos_ima_aplikacijo(p_koda text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (select 1 from fos_zaposleni where id_uporabnika = auth.uid())
    or exists (
      select 1
      from fos_zaposleni z
      join ln_fos_zaposleni_aplikacije l on l.id_zaposlenega = z.id and l.visible
      join fos_aplikacije a on a.id = l.id_aplikacije and a.visible
      where z.id_uporabnika = auth.uid() and z.visible and a.koda = p_koda
    );
$$;

-- kode vklopljenih aplikacij prijavljenega uporabnika (vstop v aplikaciji); null = račun ni zaposleni
create or replace function fos_moje_aplikacije()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case when exists (select 1 from fos_zaposleni where id_uporabnika = auth.uid()) then
    array(
      select a.koda
      from fos_zaposleni z
      join ln_fos_zaposleni_aplikacije l on l.id_zaposlenega = z.id and l.visible
      join fos_aplikacije a on a.id = l.id_aplikacije and a.visible
      where z.id_uporabnika = auth.uid() and z.visible
      order by a.vrstni_red
    )
  end;
$$;

revoke all on function fos_ima_aplikacijo(text) from public, anon;
revoke all on function fos_moje_aplikacije() from public, anon;
grant execute on function fos_ima_aplikacijo(text) to authenticated;
grant execute on function fos_moje_aplikacije() to authenticated;

-- 3. tabele in košare
create or replace function fos_ima_dostop(p_ime text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  z record;
begin
  select id, visible into z
  from fos_zaposleni where id_uporabnika = auth.uid()
  order by visible desc limit 1;

  if not found then
    return true;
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

-- neposredno urejanje kataloga komponent (vrstni red ...) samo s FIN:TV
drop policy if exists fos_tv_viri_fintv on fos_tv_viri;
create policy fos_tv_viri_fintv on fos_tv_viri as restrictive for update to authenticated
  using ((select fos_ima_aplikacijo('tv'))) with check ((select fos_ima_aplikacijo('tv')));

-- 4. funkcije zaslonov (security definer - politike tabel zanje ne veljajo): zamenja se samo pogoj, ostalo ostane
do $$
declare
  f text;
  d text;
begin
  foreach f in array array['fos_tv_nov_zaslon(text,text)', 'fos_tv_nov_kljuc(bigint)', 'fos_tv_povezi(bigint,bigint)', 'fos_tv_odvezi(bigint)', 'fos_tv_ukaz(bigint,text)'] loop
    d := pg_get_functiondef(f::regprocedure);
    d := replace(d, 'if not fos_ureja_fin_os() then', 'if not fos_ima_aplikacijo(''tv'') then');
    d := replace(d, 'samo Administracija (Super Admin).', 'samo uporabnik z dostopom FIN:TV.');
    if position('fos_ima_aplikacijo(''tv'')' in d) = 0 then
      raise exception 'Funkcija % nima pričakovanega preverjanja - migracija se ne izvede.', f;
    end if;
    execute d;
  end loop;
end;
$$;

-- vklop / izklop komponente: tudi uporabnik FIN:TV (prej samo Super Admin ali aplikacija komponente)
create or replace function fos_tv_vklop_vira(p_koda text, p_vklop boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v fos_tv_viri;
begin
  select * into v from fos_tv_viri where koda = p_koda and visible;
  if not found then raise exception 'Komponente % ni.', p_koda; end if;
  if not (fos_ima_aplikacijo('tv') or fos_tv_sme_objaviti(v.aplikacija)) then raise exception 'Nimaš dostopa do aplikacije %.', v.aplikacija; end if;
  update fos_tv_viri set vklopljen = p_vklop where id = v.id;
  update fos_tv_okna set updated_at = now() where id_vira = v.id and visible;
end;
$$;

-- 5. dodelitev Super Admina -> vse aplikacije
create or replace function fos_super_admin_aplikacije()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not new.visible then return null; end if;
  if tg_op = 'UPDATE' then
    if old.visible then return null; end if;
  end if;
  if exists (select 1 from fos_funkcije where id = new.id_funkcije and koda = 'super_admin') then
    insert into ln_fos_zaposleni_aplikacije (id_zaposlenega, id_aplikacije)
    select new.id_zaposlenega, id from fos_aplikacije where visible
    on conflict do nothing;
  end if;
  return null;
end;
$$;
drop trigger if exists fos_super_admin_aplikacije on ln_fos_zaposleni_funkcije;
create trigger fos_super_admin_aplikacije
  after insert or update of visible on ln_fos_zaposleni_funkcije
  for each row execute function fos_super_admin_aplikacije();

-- nova aplikacija -> vsem Super Adminom
create or replace function fos_nova_aplikacija_super_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not new.visible then return null; end if;
  insert into ln_fos_zaposleni_aplikacije (id_zaposlenega, id_aplikacije)
  select l.id_zaposlenega, new.id
  from ln_fos_zaposleni_funkcije l
  join fos_funkcije f on f.id = l.id_funkcije and f.koda = 'super_admin'
  where l.visible
  on conflict do nothing;
  return null;
end;
$$;
drop trigger if exists fos_nova_aplikacija_super_admin on fos_aplikacije;
create trigger fos_nova_aplikacija_super_admin
  after insert on fos_aplikacije
  for each row execute function fos_nova_aplikacija_super_admin();

revoke all on function fos_super_admin_aplikacije() from public, anon, authenticated;
revoke all on function fos_nova_aplikacija_super_admin() from public, anon, authenticated;

commit;

-- Preverjanje: Super Admini in njihove aplikacije
select z.ime, z.priimek, array_agg(a.koda order by a.vrstni_red) as aplikacije
from fos_zaposleni z
join ln_fos_zaposleni_funkcije l on l.id_zaposlenega = z.id and l.visible
join fos_funkcije f on f.id = l.id_funkcije and f.koda = 'super_admin'
left join ln_fos_zaposleni_aplikacije la on la.id_zaposlenega = z.id and la.visible
left join fos_aplikacije a on a.id = la.id_aplikacije
group by z.id, z.ime, z.priimek;
