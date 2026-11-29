-- 035: FIN:TV Odveži prenese tudi komponente.
--
-- Napaka: fos_tv_odvezi (022) pri kopiranju oken ni prenesla id_vira (stolpec je dodala 023), zato so bila okna s
-- komponentami na odvezanem zaslonu prazna. Ostalo je enako. Idempotentno. Zaženi PO 034.

create or replace function fos_tv_odvezi(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  star bigint;
  nov bigint;
begin
  if not fos_ima_aplikacijo('tv') then raise exception 'Zaslon odveže samo uporabnik z dostopom FIN:TV.'; end if;
  select id_seznama into star from fos_tv_zasloni where id = p_id;
  if star is null then raise exception 'Zaslona ni.'; end if;
  if (select count(*) from fos_tv_zasloni where id_seznama = star and visible) < 2 then return; end if;
  insert into fos_tv_seznami (ime) select ime from fos_tv_zasloni where id = p_id returning id into nov;
  insert into fos_tv_okna (id_seznama, vrsta, naslov, vrstni_red, trajanje_s, prehod, velja_od, velja_do, aktivno, datoteka, strani, vsebina, id_vira)
    select nov, vrsta, naslov, vrstni_red, trajanje_s, prehod, velja_od, velja_do, aktivno, datoteka, strani, vsebina, id_vira
    from fos_tv_okna where id_seznama = star and visible order by vrstni_red, id;
  update fos_tv_zasloni set id_seznama = nov where id = p_id;
end;
$$;

-- Preverjanje: mora vrniti true
select prosrc like '%vsebina, id_vira%' as popravljeno from pg_proc where oid = 'public.fos_tv_odvezi(bigint)'::regprocedure;
